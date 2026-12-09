package edu.uclm.tp3.common.services;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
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

/**
 * Backend service responsible for generating executable Qiskit Python code for
 * circuits built in the Circuit Editor. Loads templates, qubit layouts, and all
 * basic/generic/custom gate definitions directly from the database (QiskitCodeDao),
 * resolves transitive function dependencies in topological order, and sanitizes
 * all emitted Python definitions.
 */
@Service
public class CircuitEditorService {

    private static final Pattern DEF_HEADER_PATTERN = Pattern.compile("(?m)^\\s*def\\s+([^\\(\\r\\n]+?)\\s*\\(");
    private static final Pattern DEF_FULL_PATTERN = Pattern.compile("(?m)^(def\\s+)([^\\(\\r\\n]+?)(\\s*\\()([^)]*)(\\)\\s*:)");
    private static final Pattern DEF_PARAMS_PATTERN = Pattern.compile("def\\s+[^\\(\\r\\n]+?\\s*\\(([^)]*)\\)");
    private static final Pattern LOCAL_CIRCUIT_PATTERN = Pattern.compile("(?m)^[ \\t]*([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*QuantumCircuit\\s*\\(");
    private static final Pattern CALL_FN_PATTERN = Pattern.compile("(?<!\\.)\\b([A-Za-z_][A-Za-z0-9_]*)\\s*\\(");
    private static final Pattern GET_CALL_WITH_ARGS_PATTERN = Pattern.compile("(?<!def\\s)\\b(get[A-Za-z0-9_]+)\\s*\\(([^()]*)\\)");

    @Autowired
    private TemplateDao templateDao;

    @Autowired
    private QubitsConfigurationDao qubitsConfigurationDao;

    @Autowired
    private QiskitCodeDao qiskitCodeDao;

    private static final class OpItem {
        final int column;
        int minQubit;
        final String name;
        final List<Integer> qubits;
        Map<String, Object> dslParams;
        boolean generic;

        OpItem(int col, int minQ, String name, List<Integer> qubits, Map<String, Object> dslParams, boolean generic) {
            this.column = col;
            this.minQubit = minQ;
            this.name = name;
            this.qubits = qubits;
            this.dslParams = dslParams;
            this.generic = generic;
        }
    }

    public Map<String, Object> generateCode(CircuitEditorPayload payload) throws Exception {
        Optional<CodeTemplate> optTemplateCode = this.templateDao.findById(payload.getTemplateName());
        if (optTemplateCode.isEmpty()) {
            throw new Exception("Template not found: " + payload.getTemplateName());
        }
        String templateCode = optTemplateCode.get().getCode();

        EdCircuit circuit = payload.getCircuit();
        List<CircuitGate> gateRegistry = payload.getGateRegistry();

        // 1. Determine active qubit count
        int maxQubitIndex = -1;
        if (gateRegistry != null) {
            for (CircuitGate registration : gateRegistry) {
                if (registration.getQubits() != null) {
                    for (Integer q : registration.getQubits()) {
                        if (q != null && q > maxQubitIndex) {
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
                        if (gate != null && gate.getName() != null
                                && !"I".equals(gate.getName())
                                && (gate.getParentQubit() == null || !"0".equals(gate.getName()))) {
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

        // 2. Collect and consolidate operations ordered by (column, minQubit)
        List<OpItem> operations = collectOperations(circuit, gateRegistry);

        // 3. Load gate definitions from DB (QiskitCodeDao); payload.gateCodes only used for unsaved temporal gates
        List<QiskitCode> allDbGates = this.qiskitCodeDao.findAll();
        Map<String, String> temporalGateCodes = payload.getGateCodes() != null ? payload.getGateCodes() : Map.of();
        Map<String, String> adaptedGateCodesByName = new LinkedHashMap<>();
        Map<String, String> rawGateCodesByName = new LinkedHashMap<>();
        Map<String, String> gateToFunctionMap = new HashMap<>();
        Map<String, String> rootDefs = new LinkedHashMap<>();
        List<String> errorLines = new ArrayList<>();

        for (OpItem op : operations) {
            String gateName = op.name;
            if (gateName == null || "I".equals(gateName)) {
                continue;
            }
            if (!op.generic && ("H".equals(gateName) || "X".equals(gateName) || "M".equals(gateName) || "Measure".equalsIgnoreCase(gateName))) {
                continue;
            }
            if (adaptedGateCodesByName.containsKey(gateName)) {
                continue;
            }

            String dslType = extractDslType(op, gateName);
            String rawCode = lookupGateCode(gateName, dslType, allDbGates, temporalGateCodes);

            if (rawCode != null && !rawCode.trim().isEmpty()) {
                int opQubits = (op.qubits != null && !op.qubits.isEmpty()) ? op.qubits.size() : usedQubitsCount;
                String adaptedCode = adaptGateCode(rawCode, dslType, opQubits, gateName, op.dslParams);
                String funcName = extractFunctionName(adaptedCode);
                if (funcName == null) {
                    funcName = toSafeFunctionName(gateName);
                }

                rawGateCodesByName.put(gateName, rawCode);
                adaptedGateCodesByName.put(gateName, adaptedCode);
                gateToFunctionMap.put(gateName, funcName);
                rootDefs.putIfAbsent(funcName, adaptedCode);
            } else if (!"M".equals(gateName) && !"Measure".equalsIgnoreCase(gateName)) {
                adaptedGateCodesByName.put(gateName, null);
                errorLines.add("# Error loading gate " + gateName + "\n\n");
            }
        }

        // 4. Resolve transitive dependencies from DB (+ temporal codes) in topological post-order
        Map<String, String> orderedDefs = resolveTransitiveDependencies(rootDefs, allDbGates, temporalGateCodes);

        for (Map.Entry<String, String> entry : gateToFunctionMap.entrySet()) {
            String sanitized = orderedDefs.get(entry.getValue());
            if (sanitized != null) {
                adaptedGateCodesByName.put(entry.getKey(), sanitized);
            }
        }

        StringBuilder initialize = new StringBuilder();
        for (String defCode : orderedDefs.values()) {
            initialize.append(defCode).append("\n\n\n");
        }
        for (String errLine : errorLines) {
            initialize.append(errLine);
        }

        // 5. Generate #CALCULUS# and #MEASURES#
        StringBuilder calculus = new StringBuilder();
        StringBuilder measures = new StringBuilder();
        boolean hasExplicitMeasures = false;

        for (OpItem op : operations) {
            String gateName = op.name;
            if (gateName == null || "I".equals(gateName)) {
                continue;
            }

            if (("M".equals(gateName) || "Measure".equalsIgnoreCase(gateName))
                    && (!op.generic || adaptedGateCodesByName.get(gateName) == null)) {
                hasExplicitMeasures = true;
                String order = (op.dslParams != null && op.dslParams.get("order") != null)
                        ? op.dslParams.get("order").toString()
                        : "-";
                for (Integer q : op.qubits) {
                    int targetBit = "+".equals(order) ? q : (usedQubitsCount - q - 1);
                    calculus.append("circuit.measure(").append(q).append(", ").append(targetBit).append(")\n");
                    measures.append("circuit.measure(").append(q).append(", ").append(targetBit).append(")\n");
                }
            } else if (!op.generic && "H".equals(gateName)) {
                for (Integer q : op.qubits) {
                    calculus.append("circuit.h(").append(q).append(")\n");
                }
            } else if (!op.generic && "X".equals(gateName)) {
                for (Integer q : op.qubits) {
                    calculus.append("circuit.x(").append(q).append(")\n");
                }
            } else {
                List<String> qStrs = new ArrayList<>();
                for (Integer q : op.qubits) {
                    qStrs.add(q.toString());
                }
                String qubitsList = String.join(", ", qStrs);

                String funcName = findFunctionName(gateToFunctionMap, gateName);
                String gCode = adaptedGateCodesByName.get(gateName);
                String rawGCode = rawGateCodesByName.getOrDefault(gateName, gCode);
                CallEmissionSpec callSpec = buildCallEmissionSpec(gCode, rawGCode, op);

                boolean isInstructionWithMeasures = gCode != null
                        && (gCode.contains(".to_instruction(") || gCode.contains(".measure("));
                StringBuilder indent = new StringBuilder();
                for (Map.Entry<String, String> loopEntry : callSpec.scalarListLoops) {
                    calculus.append(indent)
                            .append("for _")
                            .append(loopEntry.getKey())
                            .append(" in ")
                            .append(loopEntry.getValue())
                            .append(":\n");
                    indent.append("\t");
                }
                if (isInstructionWithMeasures) {
                    hasExplicitMeasures = true;
                    calculus.append(indent)
                            .append("circuit.append(")
                            .append(funcName)
                            .append("(")
                            .append(callSpec.callArgs)
                            .append("), [")
                            .append(qubitsList)
                            .append("], [")
                            .append(qubitsList)
                            .append("])\n");
                } else {
                    calculus.append(indent)
                            .append("circuit.append(")
                            .append(funcName)
                            .append("(")
                            .append(callSpec.callArgs)
                            .append("), [")
                            .append(qubitsList)
                            .append("])\n");
                }
            }
        }

        // 6. Substitute template tokens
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
                templateCode = replaceTokens(templateCode, "#QUBITS_LAYOUT#", String.join(", ", layoutList));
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

        if (!hasExplicitMeasures) {
            templateCode = templateCode.replaceAll(
                    "'''\\s*\\r?\\n(?:#[^\\r\\n]*\\r?\\n)*\\s*for\\s+j\\s+in\\s+range\\(startQubit,\\s*qubits\\)\\s*:\\s*\\r?\\n\\s*circuit\\.measure\\(j,\\s*j\\)\\s*\\r?\\n'''",
                    "for j in range(startQubit, qubits) :\n\tcircuit.measure(j, j)");
        }

        Map<String, Object> result = new HashMap<>();
        result.put("CODE", templateCode);
        return result;
    }

    private List<OpItem> collectOperations(EdCircuit circuit, List<CircuitGate> gateRegistry) {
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
                String tid = (reg.getTransactionId() != null && !reg.getTransactionId().isEmpty())
                        ? reg.getTransactionId()
                        : (reg.getColumn() + "_" + reg.getParentQubit() + "_" + reg.getName());

                EdGate gridGate = getGridGate(circuit, reg.getParentQubit(), reg.getColumn());
                boolean isGeneric = isGenericPlacement(reg, gridGate);

                if (!registryMap.containsKey(tid)) {
                    int minQ = reg.getParentQubit();
                    if (reg.getQubits() != null && !reg.getQubits().isEmpty()) {
                        minQ = reg.getQubits().stream().min(Integer::compareTo).orElse(minQ);
                    }
                    List<Integer> initialQubits = reg.getQubits() != null ? new ArrayList<>(reg.getQubits()) : new ArrayList<>();
                    Map<String, Object> params = reg.getDslParams() != null
                            ? reg.getDslParams()
                            : (gridGate != null ? gridGate.getDslParams() : null);
                    registryMap.put(tid, new OpItem(reg.getColumn(), minQ, reg.getName(), initialQubits, params, isGeneric));
                } else {
                    OpItem item = registryMap.get(tid);
                    if (reg.getDslParams() != null && item.dslParams == null) {
                        item.dslParams = reg.getDslParams();
                    }
                    if (isGeneric) {
                        item.generic = true;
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
                if (item.qubits.size() > 1) {
                    item.generic = true;
                }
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
                        if (gate == null || gate.getName() == null || "I".equals(gate.getName())
                                || (gate.getParentQubit() != null && "0".equals(gate.getName()))) {
                            continue;
                        }
                        String tid = (gate.getTransactionId() != null && !gate.getTransactionId().isEmpty())
                                ? gate.getTransactionId()
                                : null;
                        if (tid != null && processedTransactions.contains(tid)) {
                            continue;
                        }
                        boolean isGeneric = isGenericGate(gate);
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
                            if (isGeneric || existing.qubits.size() > 1) existing.generic = true;
                        } else {
                            List<Integer> qs = new ArrayList<>();
                            qs.add(q);
                            if (gate.getTargetQubits() != null) {
                                qs.addAll(gate.getTargetQubits());
                            }
                            qs.sort(Integer::compareTo);
                            OpItem opItem = new OpItem(col, q, gate.getName(), qs, gate.getDslParams(), isGeneric || qs.size() > 1);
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

        return operations;
    }

    private EdGate getGridGate(EdCircuit circuit, int qubitIndex, int column) {
        if (circuit == null || circuit.getQubits() == null || qubitIndex < 0 || qubitIndex >= circuit.getQubits().size()) {
            return null;
        }
        EdQubit qubit = circuit.getQubits().get(qubitIndex);
        if (qubit == null || qubit.getGates() == null || column < 0 || column >= qubit.getGates().size()) {
            return null;
        }
        return qubit.getGates().get(column);
    }

    private boolean isGenericPlacement(CircuitGate reg, EdGate gridGate) {
        if (reg != null) {
            if (Boolean.TRUE.equals(reg.getIsGeneric())) return true;
            if (reg.getDslParams() != null && !reg.getDslParams().isEmpty()) return true;
            if (reg.getQubits() != null && reg.getQubits().size() > 1) return true;
        }
        return isGenericGate(gridGate);
    }

    private boolean isGenericGate(EdGate gate) {
        if (gate == null) return false;
        if (Boolean.TRUE.equals(gate.getIsGeneric())) return true;
        if (Boolean.TRUE.equals(gate.getIsBasicGate())) return true;
        if (Boolean.TRUE.equals(gate.getIsDslGeneric())) return true;
        if (gate.getDslParams() != null && !gate.getDslParams().isEmpty()) return true;
        return gate.getTargetQubits() != null && !gate.getTargetQubits().isEmpty();
    }

    private String extractDslType(OpItem op, String fallbackName) {
        if (op.dslParams != null && op.dslParams.get("type") != null) {
            String t = op.dslParams.get("type").toString().trim();
            if (!t.isEmpty()) return t;
        }
        return fallbackName;
    }

    private String lookupGateCode(
            String gateName,
            String dslType,
            List<QiskitCode> allDbGates,
            Map<String, String> temporalGateCodes) {

        // 1. Primary source of truth: Database (QiskitCodeDao) by exact gate name
        Optional<QiskitCode> optByName = this.qiskitCodeDao.findById(gateName);
        if (optByName.isPresent() && optByName.get().getCode() != null && !optByName.get().getCode().trim().isEmpty()) {
            return optByName.get().getCode().trim();
        }
        // 2. Unsaved temporal gate code (localStorage) if not present in DB under this name
        if (temporalGateCodes != null && temporalGateCodes.containsKey(gateName)) {
            String code = temporalGateCodes.get(gateName);
            if (code != null && !code.trim().isEmpty()) {
                return code.trim();
            }
        }
        // 3. Database fallback by dslType or case-insensitive name
        if (dslType != null && !dslType.equals(gateName)) {
            Optional<QiskitCode> optByType = this.qiskitCodeDao.findById(dslType);
            if (optByType.isPresent() && optByType.get().getCode() != null && !optByType.get().getCode().trim().isEmpty()) {
                return optByType.get().getCode().trim();
            }
        }
        if (allDbGates != null) {
            for (QiskitCode qc : allDbGates) {
                if (qc == null || qc.getName() == null || qc.getCode() == null || qc.getCode().trim().isEmpty()) continue;
                if (qc.getName().equalsIgnoreCase(gateName)
                        || (dslType != null && qc.getName().equalsIgnoreCase(dslType))) {
                    return qc.getCode().trim();
                }
            }
        }
        return null;
    }

    private static final Pattern QC_QUBIT_VAR_PATTERN = Pattern.compile("QuantumCircuit\\s*\\(\\s*([A-Za-z_][A-Za-z0-9_]*)\\b");

    private String detectQubitParamName(String code) {
        if (code != null) {
            Matcher m = QC_QUBIT_VAR_PATTERN.matcher(code);
            if (m.find()) {
                return m.group(1);
            }
        }
        return "n";
    }

    private String resolveFormattedParamValue(
            String pName,
            String curDef,
            String qubitParamName,
            int nQubits,
            Map<String, Object> dslParams) {
        String lower = pName.toLowerCase(Locale.ROOT);
        if (pName.equals(qubitParamName) || "n".equals(lower) || "qubits".equals(lower)) {
            return String.valueOf(Math.max(1, nQubits));
        }

        Object val = null;
        if (dslParams != null) {
            if (dslParams.get("values") instanceof Map<?, ?> vm && vm.containsKey(pName)) {
                val = vm.get(pName);
            } else if (dslParams.get("customParams") instanceof Map<?, ?> cm && cm.containsKey(pName)) {
                val = cm.get(pName);
            } else if (dslParams.containsKey(pName)) {
                val = dslParams.get(pName);
            }

            // Semantic fallbacks for backwards compatibility with legacy payloads
            if (val == null) {
                if ("a".equals(lower) || "targets".equals(lower)) {
                    val = dslParams.get("targets") != null ? dslParams.get("targets") : dslParams.get("value");
                } else if ("k".equals(lower) || "iterations".equals(lower)) {
                    val = dslParams.get("iterations") != null ? dslParams.get("iterations") : dslParams.get("k");
                } else if ("control".equals(lower) || "controls".equals(lower)) {
                    val = dslParams.get("controls") != null ? dslParams.get("controls") : dslParams.get("control");
                } else if ("controlled".equals(lower) || "target".equals(lower)) {
                    val = dslParams.get("controlled") != null ? dslParams.get("controlled") : dslParams.get("target");
                } else if ("alpha".equals(lower) || "phase".equals(lower) || "angle".equals(lower)) {
                    val = dslParams.get("phase") != null ? dslParams.get("phase") : dslParams.get("alpha");
                } else if ("order".equals(lower)) {
                    val = dslParams.get("order");
                }
            }
        }

        if (val == null || String.valueOf(val).trim().isEmpty()) {
            return (curDef != null && !curDef.isEmpty()) ? curDef : null;
        }

        boolean curDefExpectsList = curDef == null || curDef.isEmpty() || "None".equals(curDef) || curDef.startsWith("[");
        if (curDefExpectsList
                && ("a".equals(lower) || "targets".equals(lower) || "control".equals(lower) || "controls".equals(lower))) {
            return formatPythonList(val);
        }
        if ("order".equals(lower)) {
            String ord = String.valueOf(val).trim().replace("'", "").replace("\"", "");
            return ("+".equals(ord) || "-".equals(ord)) ? ("'" + ord + "'") : ((curDef != null && !curDef.isEmpty()) ? curDef : "'+'");
        }
        return formatDynamicParamValue(pName, val, curDef);
    }

    private String adaptGateCode(String rawCode, String gateType, int n, String gateName, Map<String, Object> params) {
        String adapted = sanitizePythonGateDef(rawCode, null);
        int safeN = Math.max(1, n);

        String targetFn = toSafeFunctionName(gateName);
        String existingFn = extractFunctionName(adapted);
        if (existingFn != null && gateName != null && gateType != null
                && !gateName.equals(gateType) && !existingFn.equals(targetFn)) {
            adapted = adapted.replaceFirst("(?m)^def\\s+" + Pattern.quote(existingFn) + "\\b", "def " + Matcher.quoteReplacement(targetFn));
        }

        String qubitParamName = detectQubitParamName(adapted);
        Matcher defMatcher = DEF_FULL_PATTERN.matcher(adapted);
        if (defMatcher.find()) {
            boolean hadAngleParamInDef = false;
            List<String> updatedParts = new ArrayList<>();

            boolean hadDefaultParam = false;
            for (String rawPart : defMatcher.group(4).split(",(?![^\\[]*\\])")) {
                String part = rawPart.trim();
                if (part.isEmpty()) continue;
                String[] eqSplit = part.split("=", 2);
                String pName = eqSplit[0].trim();
                String curDef = eqSplit.length > 1 ? eqSplit[1].trim() : "";
                if (curDef.contains("math.pi") || curDef.contains("pi")) {
                    hadAngleParamInDef = true;
                }

                String formatted = resolveFormattedParamValue(pName, curDef, qubitParamName, safeN, params);
                String emittedPart;
                if (formatted != null && formatted.startsWith("[") && formatted.endsWith("]")
                        && !isNativeListParam(adapted, pName, curDef)) {
                    // Keep scalar default on functions that don't handle list arguments natively;
                    // the top-level #CALCULUS# emitter will iterate over the multi-value list.
                    emittedPart = (!curDef.isEmpty() || !hadDefaultParam) ? part : (pName + " = 0");
                } else if (formatted != null) {
                    emittedPart = pName + " = " + formatted;
                } else {
                    emittedPart = (!curDef.isEmpty() || !hadDefaultParam) ? part : (pName + " = 0");
                }
                if (emittedPart.contains("=")) {
                    hadDefaultParam = true;
                }
                updatedParts.add(emittedPart);
            }

            String replacement = defMatcher.group(1) + defMatcher.group(2) + defMatcher.group(3)
                    + String.join(", ", updatedParts) + defMatcher.group(5);
            adapted = defMatcher.replaceFirst(Matcher.quoteReplacement(replacement));

            if (params != null && !hadAngleParamInDef) {
                Object phaseObj = params.get("phase") != null ? params.get("phase") : params.get("alpha");
                if (phaseObj != null && !(phaseObj instanceof List<?>) && !String.valueOf(phaseObj).trim().isEmpty()) {
                    String rawPhase = String.valueOf(phaseObj).trim();
                    if (!rawPhase.contains(",") && !(rawPhase.startsWith("[") && rawPhase.endsWith("]"))) {
                        String phaseStr = rawPhase.replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");
                        adapted = adapted.replaceAll(
                                "(\\.\\s*append\\s*\\(\\s*get[A-Za-z0-9_]+\\s*\\(\\s*[^,)]+\\s*,\\s*)math\\.pi(?:\\s*[/*+-]\\s*[0-9.]+)?",
                                "$1" + Matcher.quoteReplacement(phaseStr));
                    }
                }
            }
        }

        return adapted;
    }

    private Map<String, String> resolveTransitiveDependencies(
            Map<String, String> rootDefs,
            List<QiskitCode> allDbGates,
            Map<String, String> temporalGateCodes) {

        Map<String, String> availableByFn = new LinkedHashMap<>();
        Map<String, String> lowerToCanonical = new HashMap<>();

        if (allDbGates != null) {
            for (QiskitCode qc : allDbGates) {
                registerAvailableDef(qc != null ? qc.getName() : null, qc != null ? qc.getCode() : null, availableByFn, lowerToCanonical);
            }
        }
        if (temporalGateCodes != null) {
            for (Map.Entry<String, String> entry : temporalGateCodes.entrySet()) {
                registerAvailableDef(entry.getKey(), entry.getValue(), availableByFn, lowerToCanonical);
            }
        }

        Map<String, String> orderedDefs = new LinkedHashMap<>();
        Set<String> visiting = new HashSet<>();
        Set<String> visited = new HashSet<>();

        for (String rootFn : rootDefs.keySet()) {
            resolveDfs(rootFn, rootDefs, availableByFn, lowerToCanonical, visiting, visited, orderedDefs);
        }

        Map<String, Integer> knownParamCounts = new HashMap<>();
        for (Map.Entry<String, String> entry : orderedDefs.entrySet()) {
            String cleaned = sanitizePythonGateDef(entry.getValue(), null);
            entry.setValue(cleaned);
            knownParamCounts.put(entry.getKey(), extractParamCount(cleaned));
        }
        for (Map.Entry<String, String> entry : orderedDefs.entrySet()) {
            entry.setValue(sanitizePythonGateDef(entry.getValue(), knownParamCounts));
        }

        return orderedDefs;
    }

    private void registerAvailableDef(
            String gateName,
            String code,
            Map<String, String> availableByFn,
            Map<String, String> lowerToCanonical) {
        if (code == null || code.trim().isEmpty()) return;
        String trimmed = code.trim();
        String fn = extractFunctionName(trimmed);
        if (fn != null) {
            availableByFn.putIfAbsent(fn, trimmed);
            lowerToCanonical.putIfAbsent(fn.toLowerCase(Locale.ROOT), fn);
        }
        if (gateName != null && !gateName.trim().isEmpty()) {
            String safeFn = toSafeFunctionName(gateName);
            availableByFn.putIfAbsent(safeFn, trimmed);
            lowerToCanonical.putIfAbsent(safeFn.toLowerCase(Locale.ROOT), fn != null ? fn : safeFn);
        }
    }

    private void resolveDfs(
            String fnName,
            Map<String, String> rootDefs,
            Map<String, String> availableByFn,
            Map<String, String> lowerToCanonical,
            Set<String> visiting,
            Set<String> visited,
            Map<String, String> orderedDefs) {

        if (fnName == null || fnName.isEmpty() || visited.contains(fnName) || visiting.contains(fnName)) {
            return;
        }

        String canonicalFn = fnName;
        String code = rootDefs.getOrDefault(fnName, availableByFn.get(fnName));
        if (code == null) {
            String mapped = lowerToCanonical.get(fnName.toLowerCase(Locale.ROOT));
            if (mapped != null) {
                canonicalFn = mapped;
                code = rootDefs.getOrDefault(mapped, availableByFn.get(mapped));
            }
        }
        if (code == null || code.trim().isEmpty() || visited.contains(canonicalFn) || visiting.contains(canonicalFn)) {
            return;
        }

        visiting.add(canonicalFn);

        String bodyWithoutHeader = DEF_HEADER_PATTERN.matcher(code).replaceFirst("");
        Matcher m = CALL_FN_PATTERN.matcher(bodyWithoutHeader);
        while (m.find()) {
            String called = m.group(1);
            if (called.equals(canonicalFn)) {
                continue;
            }
            if (rootDefs.containsKey(called)
                    || availableByFn.containsKey(called)
                    || lowerToCanonical.containsKey(called.toLowerCase(Locale.ROOT))) {
                resolveDfs(called, rootDefs, availableByFn, lowerToCanonical, visiting, visited, orderedDefs);
            }
        }

        visiting.remove(canonicalFn);
        visited.add(canonicalFn);
        orderedDefs.put(canonicalFn, code.trim());
    }

    private static class CallEmissionSpec {
        final String callArgs;
        final List<Map.Entry<String, String>> scalarListLoops;

        CallEmissionSpec(String callArgs, List<Map.Entry<String, String>> scalarListLoops) {
            this.callArgs = callArgs;
            this.scalarListLoops = scalarListLoops;
        }
    }

    private boolean isNativeListParam(String code, String paramName, String rawDefault) {
        if (rawDefault != null && rawDefault.trim().startsWith("[")) {
            return true;
        }
        if (code == null || paramName == null || paramName.isEmpty()) {
            return false;
        }
        String body = DEF_HEADER_PATTERN.matcher(code).replaceFirst("");
        String quoted = Pattern.quote(paramName);
        if (Pattern.compile("\\bisinstance\\s*\\(\\s*" + quoted + "\\b").matcher(body).find()) return true;
        if (Pattern.compile("\\bfor\\s+[A-Za-z_][A-Za-z0-9_]*\\s+in\\s+\\(?\\s*" + quoted + "\\b").matcher(body).find()) return true;
        if (Pattern.compile("\\b" + quoted + "\\s*\\[").matcher(body).find()) return true;
        if (Pattern.compile("\\blen\\s*\\(\\s*" + quoted + "\\s*\\)").matcher(body).find()) return true;
        if (Pattern.compile("\\.mcp\\s*\\([^,]+,\\s*" + quoted + "\\s*,").matcher(body).find()) return true;
        if (Pattern.compile("\\.append\\s*\\([^\\r\\n]*\\)\\s*,\\s*" + quoted + "\\s*(?:,|\\))").matcher(body).find()) return true;
        return false;
    }

    private Map<String, String> extractRawParamDefaults(String rawCode) {
        Map<String, String> defaults = new HashMap<>();
        if (rawCode == null) return defaults;
        Matcher m = DEF_PARAMS_PATTERN.matcher(rawCode);
        if (!m.find()) return defaults;
        for (String rawPart : m.group(1).trim().split(",(?![^\\[]*\\])")) {
            String part = rawPart.trim();
            if (part.isEmpty()) continue;
            String[] eq = part.split("=", 2);
            defaults.put(eq[0].trim(), eq.length > 1 ? eq[1].trim() : "");
        }
        return defaults;
    }

    private CallEmissionSpec buildCallEmissionSpec(String gateCode, String rawGateCode, OpItem op) {
        if (gateCode == null) return new CallEmissionSpec("", List.of());
        Matcher matcher = DEF_PARAMS_PATTERN.matcher(gateCode);
        if (!matcher.find()) return new CallEmissionSpec("", List.of());

        String paramsStr = matcher.group(1).trim();
        if (paramsStr.isEmpty()) return new CallEmissionSpec("", List.of());

        int nQubits = op.qubits.size();
        String qubitParamName = detectQubitParamName(gateCode);
        Map<String, String> rawDefaults = extractRawParamDefaults(rawGateCode);
        List<String> argList = new ArrayList<>();
        List<Map.Entry<String, String>> scalarListLoops = new ArrayList<>();

        for (String rawPart : paramsStr.split(",(?![^\\[]*\\])")) {
            String part = rawPart.trim();
            if (part.isEmpty()) continue;
            String[] eqSplit = part.split("=", 2);
            String paramName = eqSplit[0].trim();
            String curDef = eqSplit.length > 1 ? eqSplit[1].trim() : "";

            String formatted = resolveFormattedParamValue(paramName, curDef, qubitParamName, nQubits, op.dslParams);
            if (formatted != null && !formatted.isEmpty()) {
                boolean isListValue = formatted.startsWith("[") && formatted.endsWith("]");
                String rawDef = rawDefaults.getOrDefault(paramName, curDef);
                if (isListValue && !isNativeListParam(rawGateCode, paramName, rawDef)) {
                    scalarListLoops.add(Map.entry(paramName, formatted));
                    argList.add("_" + paramName);
                } else {
                    argList.add(formatted);
                }
            }
        }
        return new CallEmissionSpec(String.join(", ", argList), scalarListLoops);
    }

    private String formatDynamicParamValue(String paramName, Object val, String currentDefault) {
        if (val instanceof List<?>) {
            return formatPythonList(val);
        }
        String raw = String.valueOf(val).trim();
        if (currentDefault != null && currentDefault.startsWith("[")) {
            return formatPythonList(raw);
        }
        if (currentDefault != null && (currentDefault.startsWith("'") || currentDefault.startsWith("\""))) {
            String unquoted = raw.replaceAll("^['\"]|['\"]$", "");
            return "'" + unquoted + "'";
        }
        if (raw.contains(",") || (raw.startsWith("[") && raw.endsWith("]"))) {
            return formatPythonList(raw);
        }
        return raw.replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");
    }

    private String sanitizePythonGateDef(String code, Map<String, Integer> knownParamCounts) {
        if (code == null) return "";
        String result = code.trim();

        Matcher defMatcher = DEF_FULL_PATTERN.matcher(result);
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

        Matcher localCircMatcher = LOCAL_CIRCUIT_PATTERN.matcher(result);
        if (localCircMatcher.find()) {
            String localVar = localCircMatcher.group(1);
            result = result.replaceAll("\\bcircuits\\[\\d+\\]\\.", Matcher.quoteReplacement(localVar + "."));
            if (!"circuit".equals(localVar)) {
                result = result.replaceAll("(?<![.\\w])circuit\\.", Matcher.quoteReplacement(localVar + "."));
            }
        }

        if (result.contains(".to_gate(")) {
            result = result.replaceAll("(?m)^[ \\t]*[A-Za-z_][A-Za-z0-9_]*\\.barrier[ \\t]*\\([^)]*\\)[ \\t]*(?:\\r?\\n)?", "");
        }

        result = result.replaceAll("(?m)^([ \\t]*)(U|qc)\\.(get[A-Za-z0-9_]+)\\s*\\([^)]*\\)\\s*$", "$1$2.append($3(n), list(range(n)))");
        result = result.replaceAll("(?m)\\b(U|qc)\\.append\\(\\s*(get[A-Za-z0-9_]+\\s*\\([^()]*\\))\\s*\\)\\s*$", "$1.append($2, list(range(n)))");
        result = result.replace("3.141592653589793", "math.pi");
        result = result.replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");

        if (knownParamCounts != null && !knownParamCounts.isEmpty()) {
            Matcher callMatcher = GET_CALL_WITH_ARGS_PATTERN.matcher(result);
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

    private int extractParamCount(String code) {
        if (code == null) return 0;
        Matcher m = DEF_PARAMS_PATTERN.matcher(code);
        if (!m.find()) return 0;
        String params = m.group(1).trim();
        if (params.isEmpty()) return 0;
        int count = 0;
        for (String p : params.split(",(?![^\\[]*\\])")) {
            if (!p.trim().isEmpty()) count++;
        }
        return count;
    }

    private String extractFunctionName(String code) {
        if (code == null) return null;
        Matcher matcher = DEF_HEADER_PATTERN.matcher(code);
        return matcher.find() ? sanitizePythonIdentifier(matcher.group(1)) : null;
    }

    private String sanitizePythonIdentifier(String rawName) {
        if (rawName == null || rawName.trim().isEmpty()) return "getGate";
        String sanitized = rawName.trim().replaceAll("[^A-Za-z0-9_]", "_");
        if (sanitized.isEmpty() || Character.isDigit(sanitized.charAt(0))) {
            sanitized = "get_" + sanitized;
        }
        return sanitized;
    }

    private String toSafeFunctionName(String gateName) {
        if (gateName == null || gateName.trim().isEmpty()) return "getGate";
        String sanitized = gateName.trim().replaceAll("[^a-zA-Z0-9_]", "_");
        if (sanitized.isEmpty()) return "getGate";
        if (sanitized.startsWith("get")) return sanitized;
        return Character.isDigit(sanitized.charAt(0)) ? "get_" + sanitized : "get" + sanitized;
    }

    private String findFunctionName(Map<String, String> gateToFunctionMap, String gateName) {
        if (gateToFunctionMap.containsKey(gateName)) {
            return gateToFunctionMap.get(gateName);
        }
        for (Map.Entry<String, String> entry : gateToFunctionMap.entrySet()) {
            String key = entry.getKey();
            if (key.equalsIgnoreCase(gateName)
                    || key.replace(" ", "_").equalsIgnoreCase(gateName.replace(" ", "_"))) {
                return entry.getValue();
            }
        }
        return toSafeFunctionName(gateName);
    }

    private String formatPythonList(Object val) {
        if (val == null) return "[2]";
        if (val instanceof List<?> list) {
            List<String> items = new ArrayList<>();
            for (Object obj : list) {
                if (obj != null) {
                    String s = obj.toString().trim().replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");
                    if (!s.isEmpty()) items.add(s);
                }
            }
            return "[" + String.join(", ", items) + "]";
        }
        String str = val.toString().trim();
        String inner = (str.startsWith("[") && str.endsWith("]"))
                ? str.substring(1, str.length() - 1).trim()
                : str;
        List<String> items = new ArrayList<>();
        for (String p : inner.split(",")) {
            String cleaned = p.trim().replaceAll("(?<![.\\w])pi(?![\\w])", "math.pi");
            if (!cleaned.isEmpty()) items.add(cleaned);
        }
        return "[" + String.join(", ", items) + "]";
    }

    private String replaceTokens(String templateCode, String token, String replacement) {
        return templateCode.contains(token) ? templateCode.replace(token, replacement) : templateCode;
    }
}
