package edu.uclm.tp3.common.model;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public class EdGate {
    private String id;
    private int qubits;
    private int columnIndex;
    private String gateName;

    private Integer parentQubit;
    private List<Integer> targetQubits;
    private String transactionId;
    private Map<String, Object> dslParams;
    private Boolean isGeneric;
    private Boolean isBasicGate;
    private Boolean isDslGeneric;

    public EdGate() {
        this.id = UUID.randomUUID().toString();
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public int getQubits() {
        return qubits;
    }

    public void setQubits(int qubits) {
        this.qubits = qubits;
    }

    public int getColumnIndex() {
        return columnIndex;
    }

    public void setColumnIndex(int columnIndex) {
        this.columnIndex = columnIndex;
    }

    public String getName() {
        return gateName;
    }

    public void setName(String gateName) {
        this.gateName = gateName;
    }

    public Integer getParentQubit() {
        return parentQubit;
    }

    public void setParentQubit(Integer parentQubit) {
        this.parentQubit = parentQubit;
    }

    public List<Integer> getTargetQubits() {
        return targetQubits;
    }

    public void setTargetQubits(List<Integer> targetQubits) {
        this.targetQubits = targetQubits;
    }

    public String getTransactionId() {
        return transactionId;
    }

    public void setTransactionId(String transactionId) {
        this.transactionId = transactionId;
    }

    public Map<String, Object> getDslParams() {
        return dslParams;
    }

    public void setDslParams(Map<String, Object> dslParams) {
        this.dslParams = dslParams;
    }

    public Boolean getIsGeneric() {
        return isGeneric;
    }

    public void setIsGeneric(Boolean isGeneric) {
        this.isGeneric = isGeneric;
    }

    public Boolean getIsBasicGate() {
        return isBasicGate;
    }

    public void setIsBasicGate(Boolean isBasicGate) {
        this.isBasicGate = isBasicGate;
    }

    public Boolean getIsDslGeneric() {
        return isDslGeneric;
    }

    public void setIsDslGeneric(Boolean isDslGeneric) {
        this.isDslGeneric = isDslGeneric;
    }
}
