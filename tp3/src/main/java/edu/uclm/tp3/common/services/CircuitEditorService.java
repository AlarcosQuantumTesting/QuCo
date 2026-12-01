package edu.uclm.tp3.common.services;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import edu.uclm.tp3.common.model.CircuitEditorPayload;
import edu.uclm.tp3.common.model.CircuitGate;
import edu.uclm.tp3.common.model.CodeTemplate;
import edu.uclm.tp3.common.model.EdCircuit;
import edu.uclm.tp3.common.model.EdGate;
import edu.uclm.tp3.common.model.EdQubit;
import edu.uclm.tp3.common.model.QiskitCode;
import edu.uclm.tp3.common.model.QubitsConfiguration;
import edu.uclm.tp3.dao.QiskitCodeDao;
import edu.uclm.tp3.dao.QubitsConfigurationDao;
import edu.uclm.tp3.dao.TemplateDao;

@Service
public class CircuitEditorService {

    @Autowired
    private TemplateDao templateDao;

    @Autowired
    private QubitsConfigurationDao qubitsConfigurationDao;

    @Autowired
    private QiskitCodeDao qiskitCodeDao;

    public Map<String, Object> generateCode(CircuitEditorPayload payload) throws Exception {
        Optional<CodeTemplate> optTemplateCode = this.templateDao.findById(payload.getTemplateName());
        if (optTemplateCode.isEmpty()) {
            throw new Exception("Template not found: " + payload.getTemplateName());
        }
        String templateCode = optTemplateCode.get().getCode();

        EdCircuit circuit = payload.getCircuit();
        List<CircuitGate> gateRegistry = payload.getGateRegistry();

        int maxQubitIndex = -1;
        if (gateRegistry != null) {
            for (CircuitGate registration : gateRegistry) {
                if (registration.getQubits() != null) {
                    for (Integer q : registration.getQubits()) {
                        if (q > maxQubitIndex) {
                            maxQubitIndex = q;
                        }
                    }
                }
            }
        }
        if (circuit != null && circuit.getQubits() != null) {
            for (int i = 0; i < circuit.getQubits().size(); i++) {
                EdQubit qubit = circuit.getQubits().get(i);
                if (qubit.getGates() != null) {
                    for (EdGate gate : qubit.getGates()) {
                        if (gate != null && gate.getName() != null && !gate.getName().equals("I") && !gate.getName().equals("0")) {
                            if (i > maxQubitIndex) {
                                maxQubitIndex = i;
                            }
                        }
                    }
                }
            }
        }
        
        int usedQubitsCount = (maxQubitIndex >= 0)
            ? (maxQubitIndex + 1)
            : ((circuit != null && circuit.getQubits() != null && !circuit.getQubits().isEmpty())
                ? Math.min(circuit.getQubits().size(), 4)
                : 4);

        Map<String, String> usedGatesMapping = new LinkedHashMap<>();

        if (circuit != null && circuit.getQubits() != null) {
            for (EdQubit qubit : circuit.getQubits()) {
                if (qubit.getGates() != null) {
                    for (EdGate gate : qubit.getGates()) {
                        String gateName = gate.getName();
                        if (gateName != null && !gateName.equals("I") && !gateName.equals("M") && !gateName.equalsIgnoreCase("Measure") && !gateName.equals("H") && !gateName.equals("X")) {
                            if (gate.getParentQubit() != null && "0".equals(gateName)) {
                                continue;
                            }
                            if (!usedGatesMapping.containsKey(gateName)) {
                                if (payload.getGateCodes() != null && payload.getGateCodes().containsKey(gateName)) {
                                    usedGatesMapping.put(gateName, payload.getGateCodes().get(gateName));
                                } else {
                                    Optional<QiskitCode> optQiskitCode = this.qiskitCodeDao.findById(gateName);
                                    if (optQiskitCode.isPresent()) {
                                        usedGatesMapping.put(gateName, optQiskitCode.get().getCode());
                                    } else {
                                        usedGatesMapping.put(gateName, null);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if (gateRegistry != null) {
            for (CircuitGate reg : gateRegistry) {
                String gateName = reg.getName();
                if (gateName != null && !gateName.equals("I") && !gateName.equals("M") && !gateName.equalsIgnoreCase("Measure") && !gateName.equals("H") && !gateName.equals("X")) {
                    if (!usedGatesMapping.containsKey(gateName)) {
                        if (payload.getGateCodes() != null && payload.getGateCodes().containsKey(gateName)) {
                            usedGatesMapping.put(gateName, payload.getGateCodes().get(gateName));
                        } else {
                            Optional<QiskitCode> optQiskitCode = this.qiskitCodeDao.findById(gateName);
                            if (optQiskitCode.isPresent()) {
                                usedGatesMapping.put(gateName, optQiskitCode.get().getCode());
                            } else {
                                usedGatesMapping.put(gateName, null);
                            }
                        }
                    }
                }
            }
        }

        class OpItem {
            int column;
            int minQubit;
            String name;
            List<Integer> qubits;
            Map<String, Object> dslParams;

            OpItem(int col, int minQ, String n, List<Integer> qs, Map<String, Object> dslParams) {
                this.column = col;
                this.minQubit = minQ;
                this.name = n;
                this.qubits = qs;
                this.dslParams = dslParams;
            }
        }

        List<OpItem> operations = new ArrayList<>();
        Set<String> processedTransactions = new HashSet<>();

        if (gateRegistry != null) {
            Map<String, OpItem> registryMap = new LinkedHashMap<>();
            List<CircuitGate> sortedRegistry = new ArrayList<>(gateRegistry);
            sortedRegistry.sort((a, b) -> {
                if (a.getColumn() != b.getColumn()) {
                    return Integer.compare(a.getColumn(), b.getColumn());
                }
                return Integer.compare(a.getParentQubit(), b.getParentQubit());
            });

            for (CircuitGate reg : sortedRegistry) {
                String tid = reg.getTransactionId() != null && !reg.getTransactionId().isEmpty()
                        ? reg.getTransactionId()
                        : (reg.getColumn() + "_" + reg.getParentQubit() + "_" + reg.getName());

                if (!registryMap.containsKey(tid)) {
                    int minQ = reg.getParentQubit();
                    if (reg.getQubits() != null && !reg.getQubits().isEmpty()) {
                        minQ = reg.getQubits().stream().min(Integer::compareTo).orElse(minQ);
                    }
                    List<Integer> initialQubits = reg.getQubits() != null ? new ArrayList<>(reg.getQubits()) : new ArrayList<>();
                    registryMap.put(tid, new OpItem(reg.getColumn(), minQ, reg.getName(), initialQubits, reg.getDslParams()));
                } else {
                    OpItem item = registryMap.get(tid);
                    if (reg.getDslParams() != null && item.dslParams == null) {
                        item.dslParams = reg.getDslParams();
                    }
                    if (reg.getQubits() != null) {
                        for (Integer q : reg.getQubits()) {
                            if (!item.qubits.contains(q)) {
                                item.qubits.add(q);
                            }
                        }
                        int minQ = reg.getQubits().stream().min(Integer::compareTo).orElse(item.minQubit);
                        if (minQ < item.minQubit) item.minQubit = minQ;
                    }
                }
            }

            for (Map.Entry<String, OpItem> entry : registryMap.entrySet()) {
                processedTransactions.add(entry.getKey());
                OpItem item = entry.getValue();
                item.qubits.sort(Integer::compareTo);
                operations.add(item);
            }
        }

        Map<String, OpItem> circuitFallbackMap = new LinkedHashMap<>();
        if (circuit != null && circuit.getQubits() != null) {
            for (int col = 0; col < circuit.getColumns(); col++) {
                for (int q = 0; q < circuit.getQubits().size(); q++) {
                    EdQubit qubit = circuit.getQubits().get(q);
                    if (qubit.getGates() != null && qubit.getGates().size() > col) {
                        EdGate gate = qubit.getGates().get(col);
                        if (gate == null || gate.getName() == null || gate.getName().equals("I") || (gate.getParentQubit() != null && gate.getName().equals("0"))) {
                            continue;
                        }
                        String tid = (gate.getTransactionId() != null && !gate.getTransactionId().isEmpty()) ? gate.getTransactionId() : null;
                        if (tid != null && processedTransactions.contains(tid)) {
                            continue;
                        }
                        if (tid != null && circuitFallbackMap.containsKey(tid)) {
                            OpItem existing = circuitFallbackMap.get(tid);
                            if (!existing.qubits.contains(q)) existing.qubits.add(q);
                            if (gate.getTargetQubits() != null) {
                                for (Integer tq : gate.getTargetQubits()) {
                                    if (!existing.qubits.contains(tq)) existing.qubits.add(tq);
                                }
                            }
                            existing.qubits.sort(Integer::compareTo);
                            if (gate.getDslParams() != null && existing.dslParams == null) existing.dslParams = gate.getDslParams();
                        } else {
                            List<Integer> qs = new ArrayList<>();
                            qs.add(q);
                            if (gate.getTargetQubits() != null) {
                                qs.addAll(gate.getTargetQubits());
                            }
                            qs.sort(Integer::compareTo);
                            OpItem opItem = new OpItem(col, q, gate.getName(), qs, gate.getDslParams());
                            if (tid != null) circuitFallbackMap.put(tid, opItem);
                            operations.add(opItem);
                        }
                    }
                }
            }
        }

        operations.sort((a, b) -> {
            if (a.column != b.column) return Integer.compare(a.column, b.column);
            return Integer.compare(a.minQubit, b.minQubit);
        });

        StringBuilder initialize = new StringBuilder();
        Map<String, String> gateToFunctionMap = new HashMap<>();
        Map<String, String> topLevelDefs = new LinkedHashMap<>();
        List<String> errorLines = new ArrayList<>();

        for (Map.Entry<String, String> entry : usedGatesMapping.entrySet()) {
            String gateName = entry.getKey();
            String gateCode = entry.getValue();

            if (gateCode != null) {
                OpItem matchingOp = null;
                for (OpItem oi : operations) {
                    if (oi.name != null && oi.name.equals(gateName)) {
                        matchingOp = oi;
                        break;
                    }
                }

                String adaptedCode = gateCode.trim();
                int opQubits = (matchingOp != null && matchingOp.qubits != null && !matchingOp.qubits.isEmpty())
                        ? matchingOp.qubits.size()
                        : usedQubitsCount;

                adaptedCode = adaptedCode.replaceAll("def\\s+([A-Za-z0-9_]+)\\s*\\(\\s*n\\s*=\\s*\\d+", "def $1(n = " + opQubits);

                if (matchingOp != null && matchingOp.dslParams != null) {
                    Object aVal = matchingOp.dslParams.get("targets") != null
                            ? matchingOp.dslParams.get("targets")
                            : (matchingOp.dslParams.get("values") != null ? matchingOp.dslParams.get("values") : matchingOp.dslParams.get("value"));
                    if (aVal != null) {
                        String targetsStr = formatPythonList(aVal);
                        if (adaptedCode.contains("a =") || adaptedCode.contains("a=")) {
                            adaptedCode = adaptedCode.replaceAll("a\\s*=\\s*\\[?[0-9,\\s]*\\]?", "a = " + Matcher.quoteReplacement(targetsStr));
                        } else if (adaptedCode.contains("m =")) {
                            adaptedCode = adaptedCode.replaceAll("m\\s*=\\s*\\d+", "a = " + Matcher.quoteReplacement(targetsStr));
                            adaptedCode = adaptedCode.replaceAll("def\\s+([A-Za-z0-9_]+)\\s*\\(\\s*n\\s*=\\s*\\d+\\s*,\\s*m\\s*=\\s*\\d+\\s*\\)", "def $1(n = " + opQubits + ", a = " + Matcher.quoteReplacement(targetsStr) + ")");
                        }
                    }

                    Object kVal = matchingOp.dslParams.get("iterations") != null
                            ? matchingOp.dslParams.get("iterations")
                            : matchingOp.dslParams.get("k");
                    if (kVal != null) {
                        if (adaptedCode.contains("k =") || adaptedCode.contains("k=")) {
                            adaptedCode = adaptedCode.replaceAll("k\\s*=\\s*\\d+", "k = " + kVal);
                        }
                        adaptedCode = adaptedCode.replaceAll("for\\s+_\\s+in\\s+range\\(\\s*\\d+\\s*\\):", "for _ in range(" + kVal + "):");
                    }
                }

                entry.setValue(adaptedCode);
                String funcName = extractFunctionName(adaptedCode);
                if (funcName == null) {
                    funcName = toSafeFunctionName(gateName);
                }
                gateToFunctionMap.put(gateName, funcName);
                topLevelDefs.putIfAbsent(funcName, adaptedCode);
            } else {
                errorLines.add("# Error loading gate " + gateName + "\n\n");
            }
        }

        // Emitir las funciones dependientes (resueltas vía CallNode en el DSL) antes de las puertas de la cuadrícula
        Map<String, String> availableByFuncName = buildAvailableGateDefsMap(payload);
        Map<String, String> orderedDefs = new LinkedHashMap<>();

        if (payload.getDependencyGates() != null) {
            for (String depFn : payload.getDependencyGates()) {
                if (depFn == null || depFn.trim().isEmpty()) {
                    continue;
                }
                String key = depFn.trim();
                String safeKey = toSafeFunctionName(key);
                if (orderedDefs.containsKey(key) || orderedDefs.containsKey(safeKey)) {
                    continue;
                }
                String depCode = topLevelDefs.containsKey(key)
                        ? topLevelDefs.get(key)
                        : (topLevelDefs.containsKey(safeKey) ? topLevelDefs.get(safeKey) : availableByFuncName.get(key));
                if (depCode == null || depCode.trim().isEmpty()) {
                    depCode = availableByFuncName.get(safeKey);
                }
                if (depCode != null && !depCode.trim().isEmpty()) {
                    String canonicalFn = extractFunctionName(depCode);
                    orderedDefs.putIfAbsent(canonicalFn != null ? canonicalFn : key, depCode.trim());
                }
            }
        }

        for (Map.Entry<String, String> entry : topLevelDefs.entrySet()) {
            orderedDefs.putIfAbsent(entry.getKey(), entry.getValue());
        }

        // Saneamiento final de definiciones (parámetros duplicados/inválidos, U.get*, math.pi y aridad de llamadas)
        Map<String, Integer> knownParamCounts = new HashMap<>();
        for (Map.Entry<String, String> entry : orderedDefs.entrySet()) {
            String cleaned = sanitizePythonGateDef(entry.getValue(), null);
            entry.setValue(cleaned);
            knownParamCounts.put(entry.getKey(), extractParamCount(cleaned));
        }
        for (Map.Entry<String, String> entry : orderedDefs.entrySet()) {
            entry.setValue(sanitizePythonGateDef(entry.getValue(), knownParamCounts));
        }

        for (String defCode : orderedDefs.values()) {
            initialize.append(defCode).append("\n\n\n");
        }
        for (String errLine : errorLines) {
            initialize.append(errLine);
        }

        StringBuilder calculus = new StringBuilder();
        StringBuilder measures = new StringBuilder();

        for (OpItem op : operations) {
            String gateName = op.name;
            List<String> qStrs = new ArrayList<>();
            for (Integer q : op.qubits) {
                qStrs.add(q.toString());
            }
            String qubitsList = String.join(", ", qStrs);

            if (gateName.equals("M") || gateName.equalsIgnoreCase("Measure")) {
                for (Integer q : op.qubits) {
                    int targetBit = usedQubitsCount - q - 1;
                    calculus.append("circuit.measure(").append(q).append(", ").append(targetBit).append(")\n");
                    measures.append("circuit.measure(").append(q).append(", ").append(targetBit).append(")\n");
                }
            } else if (gateName.equals("H")) {
                for (Integer q : op.qubits) {
                    calculus.append("circuit.h(").append(q).append(")\n");
                }
            } else if (gateName.equals("X")) {
                for (Integer q : op.qubits) {
                    calculus.append("circuit.x(").append(q).append(")\n");
                }
            } else {
                String displayGateName = findFunctionName(gateToFunctionMap, gateName);
                if (displayGateName == null || displayGateName.equals("0") || displayGateName.equals(gateName)) {
                    displayGateName = gateToFunctionMap.getOrDefault(gateName, "get" + (gateName.equals("0") ? "Subcircuito_0" : gateName.replace(" ", "_")));
                }
                String callArgs = "";
                if (usedGatesMapping != null && usedGatesMapping.containsKey(gateName)) {
                    String gCode = usedGatesMapping.get(gateName);
                    if (gCode != null) {
                        Matcher matcher = Pattern.compile("def\\s+[^\\(\\r\\n]+?\\s*\\((.*?)\\)").matcher(gCode);
                        if (matcher.find()) {
                            String paramsStr = matcher.group(1).trim();
                            int nQubits = op.qubits.size();

                            Object aVal = null;
                            if (op.dslParams != null) {
                                if (op.dslParams.get("targets") != null) aVal = op.dslParams.get("targets");
                                else if (op.dslParams.get("values") != null) aVal = op.dslParams.get("values");
                                else if (op.dslParams.get("value") != null) aVal = op.dslParams.get("value");
                            }
                            if (aVal == null) {
                                Matcher aDefMatcher = Pattern.compile("a\\s*=\\s*(\\[?[0-9,\\s]+\\]?)").matcher(paramsStr);
                                if (aDefMatcher.find()) {
                                    aVal = aDefMatcher.group(1);
                                }
                            }
                            if (aVal == null && (gateName.equals("Oracle") || gateName.equals("Grover"))) {
                                aVal = "[2]";
                            }

                            Object kVal = (op.dslParams != null && (op.dslParams.get("iterations") != null || op.dslParams.get("k") != null))
                                    ? (op.dslParams.get("iterations") != null ? op.dslParams.get("iterations") : op.dslParams.get("k"))
                                    : null;
                            if (kVal == null) {
                                Matcher kDefMatcher = Pattern.compile("k\\s*=\\s*(\\d+)").matcher(paramsStr);
                                if (kDefMatcher.find()) kVal = kDefMatcher.group(1);
                                else kVal = "2";
                            }

                            Object mVal = (op.dslParams != null && op.dslParams.get("value") != null) ? op.dslParams.get("value") : null;
                            if (mVal == null && gateName.equals("Oracle")) {
                                List<OpItem> oracles = new ArrayList<>();
                                for (OpItem oi : operations) {
                                    if (oi.name.equals("Oracle")) oracles.add(oi);
                                }
                                int idx = oracles.indexOf(op);
                                mVal = (idx % 2 == 0) ? 4 : 9;
                            }

                            List<String> argList = new ArrayList<>();
                            String[] rawParamParts = paramsStr.split(",(?![^\\[]*\\])");
                            for (String part : rawParamParts) {
                                String paramName = part.split("=")[0].trim();
                                if (paramName.equals("n")) {
                                    argList.add(String.valueOf(nQubits));
                                } else if (paramName.equals("a")) {
                                    argList.add(formatPythonList(aVal));
                                } else if (paramName.equals("k")) {
                                    argList.add(String.valueOf(kVal));
                                } else if (paramName.equals("m")) {
                                    argList.add(String.valueOf(mVal != null ? mVal : "2"));
                                }
                            }
                            if (argList.isEmpty() && paramsStr.contains("n")) {
                                argList.add(String.valueOf(nQubits));
                            }
                            callArgs = String.join(", ", argList);
                        }
                    }
                }
                calculus.append("circuit.append(").append(displayGateName).append("(").append(callArgs).append("), [").append(qubitsList).append("])\n");
            }
        }

        templateCode = replaceTokens(templateCode, "#QUBITS#", String.valueOf(usedQubitsCount));
        templateCode = replaceTokens(templateCode, "#OUTPUT_QUBITS#", String.valueOf(usedQubitsCount));

        if (payload.getQubitsConfigurationName() != null) {
            Optional<QubitsConfiguration> optConfig = this.qubitsConfigurationDao.findById(payload.getQubitsConfigurationName());
            if (optConfig.isPresent() && optConfig.get().getMatrix() != null) {
                int[] matrix = optConfig.get().getMatrix();
                List<String> layoutList = new ArrayList<>();
                int sliceEnd = Math.min(usedQubitsCount, matrix.length);
                for (int i = 0; i < sliceEnd; i++) {
                    layoutList.add(String.valueOf(matrix[i]));
                }
                String layoutStr = String.join(", ", layoutList);
                templateCode = replaceTokens(templateCode, "#QUBITS_LAYOUT#", layoutStr);
            } else {
                templateCode = replaceTokens(templateCode, ", initial_layout=[#QUBITS_LAYOUT#])", ")");
            }
        } else {
            templateCode = replaceTokens(templateCode, ", initial_layout=[#QUBITS_LAYOUT#])", ")");
        }

        templateCode = templateCode.replaceAll("(?m)^from\\s+math\\s+import\\s+pi\\s*$", "import math");
        templateCode = replaceTokens(templateCode, "#INITIALIZE#", initialize.toString());
        templateCode = replaceTokens(templateCode, "#CALCULUS#", calculus.toString());
        templateCode = replaceTokens(templateCode, "#MEASURES#", measures.toString());
        templateCode = replaceTokens(templateCode, "#SHOTS#", "1000");

        if (measures.length() == 0) {
            templateCode = templateCode.replaceAll(
                    "'''\\s*\\r?\\n(?:#[^\\r\\n]*\\r?\\n)*\\s*for\\s+j\\s+in\\s+range\\(startQubit,\\s*qubits\\)\\s*:\\s*\\r?\\n\\s*circuit\\.measure\\(j,\\s*j\\)\\s*\\r?\\n'''",
                    "for j in range(startQubit, qubits) :\n\tcircuit.measure(j, j)");
        }

        Map<String, Object> result = new HashMap<>();
        result.put("CODE", templateCode);

        return result;
    }

    private String replaceTokens(String templateCode, String token, String replacement) {
        if (templateCode.contains(token)) {
            return templateCode.replace(token, replacement);
        }
        return templateCode;
    }

    private String findFunctionName(Map<String, String> gateToFunctionMap, String gateName) {
        if (gateToFunctionMap.containsKey(gateName)) {
            return gateToFunctionMap.get(gateName);
        }
        for (Map.Entry<String, String> entry : gateToFunctionMap.entrySet()) {
            String key = entry.getKey();
            if (key.equalsIgnoreCase(gateName) ||
                    key.replace(" ", "_").equalsIgnoreCase(gateName.replace(" ", "_"))) {
                return entry.getValue();
            }
        }
        return gateName;
    }

    private String extractFunctionName(String code) {
        if (code == null)
            return null;
        Pattern pattern = Pattern.compile("(?m)^\\s*def\\s+([^\\(\\r\\n]+?)\\s*\\(");
        Matcher matcher = pattern.matcher(code);
        if (matcher.find()) {
            return sanitizePythonIdentifier(matcher.group(1));
        }
        return null;
    }

    private String sanitizePythonIdentifier(String rawName) {
        if (rawName == null || rawName.trim().isEmpty()) {
            return "getGate";
        }
        String sanitized = rawName.trim().replaceAll("[^A-Za-z0-9_]", "_");
        if (sanitized.isEmpty() || Character.isDigit(sanitized.charAt(0))) {
            sanitized = "get_" + sanitized;
        }
        return sanitized;
    }

    private String toSafeFunctionName(String gateName) {
        if (gateName == null || gateName.isEmpty())
            return "getGate";
        String sanitized = gateName.replaceAll("[^a-zA-Z0-9_]", "_");
        if (sanitized.startsWith("get")) {
            return sanitized;
        }
        return "get" + (sanitized.equals("0") ? "Subcircuito_0" : sanitized);
    }

    private Map<String, String> buildAvailableGateDefsMap(CircuitEditorPayload payload) {
        Map<String, String> map = new LinkedHashMap<>();

        // 1. Prioridad: puertas almacenadas en la base de datos (QiskitCodeDao)
        List<QiskitCode> allDbGates = this.qiskitCodeDao.findAll();
        if (allDbGates != null) {
            for (QiskitCode qc : allDbGates) {
                if (qc == null || qc.getCode() == null || qc.getCode().trim().isEmpty())
                    continue;
                String trimmed = qc.getCode().trim();
                String fn = extractFunctionName(trimmed);
                if (fn != null) {
                    map.putIfAbsent(fn, trimmed);
                }
                if (qc.getName() != null && !qc.getName().isEmpty()) {
                    map.putIfAbsent(qc.getName(), trimmed);
                    map.putIfAbsent(toSafeFunctionName(qc.getName()), trimmed);
                }
            }
        }

        // 2. Respaldo para puertas temporales o aún no persistidas enviadas en el payload
        if (payload != null && payload.getGateCodes() != null) {
            for (Map.Entry<String, String> entry : payload.getGateCodes().entrySet()) {
                String code = entry.getValue();
                if (code == null || code.trim().isEmpty())
                    continue;
                String trimmed = code.trim();
                String fn = extractFunctionName(trimmed);
                if (fn != null) {
                    map.putIfAbsent(fn, trimmed);
                }
                if (entry.getKey() != null && !entry.getKey().isEmpty()) {
                    map.putIfAbsent(entry.getKey(), trimmed);
                    map.putIfAbsent(toSafeFunctionName(entry.getKey()), trimmed);
                }
            }
        }

        return map;
    }

    private int extractParamCount(String code) {
        if (code == null) return 0;
        Matcher m = Pattern.compile("def\\s+[^\\(\\r\\n]+?\\s*\\(([^)]*)\\)").matcher(code);
        if (!m.find()) return 0;
        String params = m.group(1).trim();
        if (params.isEmpty()) return 0;
        int count = 0;
        for (String p : params.split(",(?![^\\[]*\\])")) {
            if (!p.trim().isEmpty()) count++;
        }
        return count;
    }

    private String sanitizePythonGateDef(String code, Map<String, Integer> knownParamCounts) {
        if (code == null) return "";
        String result = code.trim();

        // 1. Sanear nombre de función (espacios/caracteres inválidos) y parámetros duplicados o inválidos en def
        Pattern defPattern = Pattern.compile("(?m)^(def\\s+)([^\\(\\r\\n]+?)(\\s*\\()([^)]*)(\\)\\s*:)");
        Matcher defMatcher = defPattern.matcher(result);
        if (defMatcher.find()) {
            String safeFnName = sanitizePythonIdentifier(defMatcher.group(2));
            String paramsStr = defMatcher.group(4);
            Set<String> seen = new HashSet<>();
            List<String> validParts = new ArrayList<>();
            for (String rawPart : paramsStr.split(",(?![^\\[]*\\])")) {
                String part = rawPart.trim();
                if (part.isEmpty()) continue;
                String paramName = part.split("=")[0].trim();
                if (!paramName.matches("^[A-Za-z_][A-Za-z0-9_]*$")) continue;
                if (seen.contains(paramName)) continue;
                seen.add(paramName);
                validParts.add(part);
            }
            String replacement = defMatcher.group(1) + safeFnName + "(" + String.join(", ", validParts) + defMatcher.group(5);
            result = defMatcher.replaceFirst(Matcher.quoteReplacement(replacement));
        }

        // 1b. Reemplazar referencias heredadas a circuits[0]. / circuit. por la variable local de QuantumCircuit (ej. U.)
        Matcher localCircMatcher = Pattern.compile("(?m)^[ \\t]*([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*QuantumCircuit\\s*\\(").matcher(result);
        if (localCircMatcher.find()) {
            String localVar = localCircMatcher.group(1);
            result = result.replaceAll("\\bcircuits\\[\\d+\\]\\.", Matcher.quoteReplacement(localVar + "."));
            if (!"circuit".equals(localVar)) {
                result = result.replaceAll("\\bcircuit\\.", Matcher.quoteReplacement(localVar + "."));
            }
        }

        // 1c. Eliminar barreras dentro de funciones que devuelven .to_gate() (Qiskit no permite 'barrier' en un Gate)
        if (result.contains(".to_gate(")) {
            result = result.replaceAll("(?m)^[ \\t]*[A-Za-z_][A-Za-z0-9_]*\\.barrier[ \\t]*\\([^)]*\\)[ \\t]*(?:\\r?\\n)?", "");
        }

        // 2. Corregir llamadas erróneas tipo U.getMCP_p(...) -> U.append(getMCP_p(n), list(range(n)))
        result = result.replaceAll("(?m)^([ \\t]*)(U|qc)\\.(get[A-Za-z0-9_]+)\\s*\\([^)]*\\)\\s*$", "$1$2.append($3(n), list(range(n)))");

        // 3. Corregir U.append(getFoo(...)) sin lista de qubits -> añadir , list(range(n))
        result = result.replaceAll("\\b(U|qc)\\.append\\(\\s*(get[A-Za-z0-9_]+\\s*\\([^)]*\\))\\s*\\)", "$1.append($2, list(range(n)))");

        // 4. Normalizar 3.141592653589793 y pi suelto a math.pi
        result = result.replace("3.141592653589793", "math.pi");
        result = result.replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");

        // 5. Ajustar aridad de llamadas getFoo(arg1, arg2, ...) si excede los parámetros de def getFoo(...)
        if (knownParamCounts != null && !knownParamCounts.isEmpty()) {
            Pattern callPattern = Pattern.compile("(?<!def\\s)\\b(get[A-Za-z0-9_]+)\\s*\\(([^()]*)\\)");
            Matcher callMatcher = callPattern.matcher(result);
            StringBuffer sb = new StringBuffer();
            while (callMatcher.find()) {
                String calledFn = callMatcher.group(1);
                String argsStr = callMatcher.group(2);
                Integer expectedCount = knownParamCounts.get(calledFn);
                if (expectedCount != null) {
                    List<String> args = new ArrayList<>();
                    if (!argsStr.trim().isEmpty()) {
                        for (String a : argsStr.split(",(?![^\\[]*\\])")) {
                            if (!a.trim().isEmpty()) args.add(a.trim());
                        }
                    }
                    if (args.size() > expectedCount) {
                        String trimmedCall = calledFn + "(" + String.join(", ", args.subList(0, expectedCount)) + ")";
                        callMatcher.appendReplacement(sb, Matcher.quoteReplacement(trimmedCall));
                        continue;
                    }
                }
                callMatcher.appendReplacement(sb, Matcher.quoteReplacement(callMatcher.group(0)));
            }
            callMatcher.appendTail(sb);
            result = sb.toString();
        }

        return result;
    }

    private String formatPythonList(Object val) {
        if (val == null)
            return "[2]";
        if (val instanceof List) {
            List<?> list = (List<?>) val;
            List<String> items = new ArrayList<>();
            for (Object obj : list) {
                if (obj != null)
                    items.add(obj.toString().trim());
            }
            return "[" + String.join(", ", items) + "]";
        }
        String str = val.toString().trim();
        if (str.startsWith("[") && str.endsWith("]")) {
            return str;
        }
        if (str.contains(",")) {
            String[] parts = str.split(",");
            List<String> items = new ArrayList<>();
            for (String p : parts) {
                items.add(p.trim());
            }
            return "[" + String.join(", ", items) + "]";
        }
        return "[" + str + "]";
    }
}
