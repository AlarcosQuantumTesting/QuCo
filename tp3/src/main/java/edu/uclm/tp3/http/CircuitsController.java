package edu.uclm.tp3.http;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import edu.uclm.tp3.common.model.CircuitEditorPayload;
import edu.uclm.tp3.common.model.EdCircuit;
import edu.uclm.tp3.common.model.EdCircuitOperation;
import edu.uclm.tp3.common.model.EdGate;
import edu.uclm.tp3.common.model.EdQubit;
import edu.uclm.tp3.common.model.QiskitCode;
import edu.uclm.tp3.common.services.CircuitEditorService;
import edu.uclm.tp3.dao.EdCircuitDao;
import edu.uclm.tp3.dao.EdCircuitOperationDao;
import edu.uclm.tp3.dao.QiskitCodeDao;

@RestController
@RequestMapping("circuits")
@CrossOrigin(originPatterns = "*", allowCredentials = "true")
public class CircuitsController {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Autowired
    private EdCircuitDao circuitDao;

    @Autowired
    private EdCircuitOperationDao operationDao;

    @Autowired
    private QiskitCodeDao qiskitCodeDao;

    @Autowired
    private CircuitEditorService circuitEditorService;

    @PostMapping("/generateCode")
    public ResponseEntity<Map<String, Object>> generateCode(@RequestBody CircuitEditorPayload payload) throws Exception {
        Map<String, Object> result = this.circuitEditorService.generateCode(payload);
        return ResponseEntity.ok(result);
    }

    @PostMapping("/saveCircuit")
    @Transactional
    public void saveCircuit(@RequestBody EdCircuit payload) {
        if (payload == null || payload.getName() == null || payload.getName().trim().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Circuit name is required");
        }

        String name = payload.getName().trim();
        EdCircuit entity = this.circuitDao.findById(name).orElseGet(EdCircuit::new);
        entity.setName(name);
        entity.setColumns(Math.max(1, payload.getColumns()));
        entity.setDescription(payload.getDescription());

        List<EdQubit> gridQubits = payload.getQubits() != null ? payload.getQubits() : Collections.emptyList();
        int numQubits = Math.max(1, gridQubits.size());
        entity.setNumQubits(numQubits);

        // Load catalog gate names once to avoid N+1 existsById queries
        Map<String, String> gateTypesByName = loadGateTypesByName();

        // Extract sparse non-empty operations grouped by transactionId (or single cell)
        Map<String, EdCircuitOperation> groupedOps = new LinkedHashMap<>();
        Map<String, Set<Integer>> groupedQubits = new LinkedHashMap<>();

        for (int qIdx = 0; qIdx < gridQubits.size(); qIdx++) {
            EdQubit qubit = gridQubits.get(qIdx);
            if (qubit == null || qubit.getGates() == null) continue;
            for (int cIdx = 0; cIdx < qubit.getGates().size(); cIdx++) {
                EdGate gate = qubit.getGates().get(cIdx);
                if (gate == null || gate.getName() == null || "I".equals(gate.getName())) continue;
                // Skip multi-qubit filler cells whose parent is recorded on the primary cell
                if (gate.getParentQubit() != null && "0".equals(gate.getName())) continue;

                int col = gate.getColumnIndex() >= 0 ? gate.getColumnIndex() : cIdx;
                String txId = gate.getTransactionId();
                String key = (txId != null && !txId.isBlank()) ? (col + "::" + txId) : (col + "::" + qIdx + "::" + gate.getName());

                Set<Integer> qSet = groupedQubits.computeIfAbsent(key, k -> new TreeSet<>());
                qSet.add(qIdx);
                if (gate.getTargetQubits() != null) {
                    qSet.addAll(gate.getTargetQubits());
                }

                if (!groupedOps.containsKey(key)) {
                    EdCircuitOperation op = new EdCircuitOperation();
                    op.setCircuit(entity);
                    op.setColumnIndex(col);
                    op.setDisplayName(gate.getName());
                    op.setTransactionId(txId != null && !txId.isBlank() ? txId : ("T-" + UUID.randomUUID()));
                    boolean isGen = Boolean.TRUE.equals(gate.getIsGeneric())
                            || Boolean.TRUE.equals(gate.getIsBasicGate())
                            || Boolean.TRUE.equals(gate.getIsDslGeneric());
                    op.setGeneric(isGen);

                    String candidateGateName = null;
                    if (gate.getDslParams() != null && gate.getDslParams().get("type") != null) {
                        String dslType = gate.getDslParams().get("type").toString().trim();
                        if (gateTypesByName.containsKey(dslType)) {
                            candidateGateName = dslType;
                        }
                    }
                    if (candidateGateName == null && gateTypesByName.containsKey(gate.getName())) {
                        candidateGateName = gate.getName();
                    }
                    op.setGateName(candidateGateName);

                    if (gate.getDslParams() != null && !gate.getDslParams().isEmpty()) {
                        try {
                            op.setParamsJson(this.objectMapper.writeValueAsString(gate.getDslParams()));
                        } catch (Exception ignored) {
                            op.setParamsJson(null);
                        }
                    }
                    groupedOps.put(key, op);
                }
            }
        }

        entity.getOperations().clear();
        this.circuitDao.saveAndFlush(entity);

        for (Map.Entry<String, EdCircuitOperation> entry : groupedOps.entrySet()) {
            EdCircuitOperation op = entry.getValue();
            List<Integer> sortedQubits = new ArrayList<>(groupedQubits.get(entry.getKey()));
            try {
                op.setQubitsJson(this.objectMapper.writeValueAsString(sortedQubits));
            } catch (Exception e) {
                op.setQubitsJson("[]");
            }
            entity.getOperations().add(op);
        }

        this.circuitDao.save(entity);
    }

    @GetMapping("/getCircuitNames")
    public Iterator<String> getCircuitNames() {
        return this.circuitDao.findAll().stream()
                .map(EdCircuit::getName)
                .filter(n -> n != null && !n.isBlank())
                .sorted()
                .iterator();
    }

    @GetMapping("/getCircuit/{name}")
    @Transactional(readOnly = true)
    public EdCircuit getCircuit(@PathVariable String name) {
        EdCircuit circuit = this.circuitDao.findById(name)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Circuit not found: " + name));

        int numQubits = Math.max(1, circuit.getNumQubits());
        int cols = Math.max(1, circuit.getColumns());

        List<EdCircuitOperation> ops = this.operationDao.findByCircuitNameOrderByColumnIndexAsc(name);
        for (EdCircuitOperation op : ops) {
            if (op.getColumnIndex() + 1 > cols) cols = op.getColumnIndex() + 1;
            for (int q : parseQubitsJson(op.getQubitsJson())) {
                if (q + 1 > numQubits) numQubits = q + 1;
            }
        }

        List<EdQubit> qubits = new ArrayList<>(numQubits);
        for (int q = 0; q < numQubits; q++) {
            EdQubit eq = new EdQubit();
            List<EdGate> row = new ArrayList<>(cols);
            for (int c = 0; c < cols; c++) {
                EdGate empty = new EdGate();
                empty.setName("I");
                empty.setQubits(1);
                empty.setColumnIndex(c);
                row.add(empty);
            }
            eq.setGates(row);
            qubits.add(eq);
        }

        Map<String, String> gateTypesByName = loadGateTypesByName();

        for (EdCircuitOperation op : ops) {
            List<Integer> opQubits = parseQubitsJson(op.getQubitsJson());
            if (opQubits.isEmpty()) continue;
            Collections.sort(opQubits);

            Map<String, Object> params = parseParamsJson(op.getParamsJson());
            List<List<Integer>> groups = splitContiguousGroups(opQubits);
            String txId = op.getTransactionId() != null ? op.getTransactionId() : op.getId();
            String catalogType = op.getGateName() != null ? gateTypesByName.get(op.getGateName()) : null;

            for (List<Integer> group : groups) {
                int mainQ = group.get(0);
                EdGate mainGate = new EdGate();
                mainGate.setName(op.getDisplayName());
                mainGate.setQubits(group.size());
                mainGate.setColumnIndex(op.getColumnIndex());
                mainGate.setTransactionId(txId);
                mainGate.setTargetQubits(group.size() > 1 ? new ArrayList<>(group.subList(1, group.size())) : new ArrayList<>());
                mainGate.setParentQubit(null);
                if (params != null) {
                    mainGate.setDslParams(params);
                }
                if ("genericBasic".equalsIgnoreCase(catalogType)) {
                    mainGate.setIsGeneric(true);
                    mainGate.setIsBasicGate(true);
                } else if (op.isGeneric() || "generic".equalsIgnoreCase(catalogType)) {
                    mainGate.setIsGeneric(true);
                    mainGate.setIsDslGeneric(true);
                }
                qubits.get(mainQ).getGates().set(op.getColumnIndex(), mainGate);

                for (int i = 1; i < group.size(); i++) {
                    int fillerQ = group.get(i);
                    EdGate filler = new EdGate();
                    filler.setName("0");
                    filler.setQubits(1);
                    filler.setColumnIndex(op.getColumnIndex());
                    filler.setParentQubit(mainQ);
                    filler.setTransactionId(txId);
                    qubits.get(fillerQ).getGates().set(op.getColumnIndex(), filler);
                }
            }
        }

        circuit.setColumns(cols);
        circuit.setNumQubits(numQubits);
        circuit.setQubits(qubits);
        return circuit;
    }

    private Map<String, String> loadGateTypesByName() {
        Map<String, String> map = new HashMap<>();
        for (QiskitCode gate : this.qiskitCodeDao.findAll()) {
            if (gate.getName() != null) {
                map.put(gate.getName(), gate.getType());
            }
        }
        return map;
    }

    private List<Integer> parseQubitsJson(String json) {
        if (json == null || json.isBlank()) return Collections.emptyList();
        try {
            return this.objectMapper.readValue(json, new TypeReference<List<Integer>>() {});
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    private Map<String, Object> parseParamsJson(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return this.objectMapper.readValue(json, new TypeReference<Map<String, Object>>() {});
        } catch (Exception e) {
            return null;
        }
    }

    private List<List<Integer>> splitContiguousGroups(List<Integer> sorted) {
        List<List<Integer>> groups = new ArrayList<>();
        List<Integer> current = new ArrayList<>();
        current.add(sorted.get(0));
        for (int i = 1; i < sorted.size(); i++) {
            if (sorted.get(i) == sorted.get(i - 1) + 1) {
                current.add(sorted.get(i));
            } else {
                groups.add(current);
                current = new ArrayList<>();
                current.add(sorted.get(i));
            }
        }
        groups.add(current);
        return groups;
    }
}
