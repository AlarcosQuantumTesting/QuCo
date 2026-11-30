package edu.uclm.tp3.common.model;

import java.util.List;

public class CircuitEditorPayload {
    private String templateName;
    private String qubitsConfigurationName;
    private EdCircuit circuit;
    private List<CircuitGate> gateRegistry;
    private java.util.Map<String, String> gateCodes;
    private List<String> dependencyGates;

    public String getTemplateName() {
        return templateName;
    }

    public void setTemplateName(String templateName) {
        this.templateName = templateName;
    }

    public String getQubitsConfigurationName() {
        return qubitsConfigurationName;
    }

    public void setQubitsConfigurationName(String qubitsConfigurationName) {
        this.qubitsConfigurationName = qubitsConfigurationName;
    }

    public EdCircuit getCircuit() {
        return circuit;
    }

    public void setCircuit(EdCircuit circuit) {
        this.circuit = circuit;
    }

    public List<CircuitGate> getGateRegistry() {
        return gateRegistry;
    }

    public void setGateRegistry(List<CircuitGate> gateRegistry) {
        this.gateRegistry = gateRegistry;
    }

    public java.util.Map<String, String> getGateCodes() {
        return gateCodes;
    }

    public void setGateCodes(java.util.Map<String, String> gateCodes) {
        this.gateCodes = gateCodes;
    }

    public List<String> getDependencyGates() {
        return dependencyGates;
    }

    public void setDependencyGates(List<String> dependencyGates) {
        this.dependencyGates = dependencyGates;
    }
}
