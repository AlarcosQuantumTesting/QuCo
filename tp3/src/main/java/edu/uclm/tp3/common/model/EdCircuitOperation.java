package edu.uclm.tp3.common.model;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnore;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

@Entity
@Table(name = "ed_circuit_operation")
public class EdCircuitOperation {
    @Id
    @Column(length = 36)
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "circuit_name", nullable = false)
    @JsonIgnore
    private EdCircuit circuit;

    @Column(name = "gate_name", length = 255)
    private String gateName;

    @Column(name = "display_name", length = 255, nullable = false)
    private String displayName;

    @Column(name = "column_index", nullable = false)
    private int columnIndex;

    @Column(name = "qubits_json", columnDefinition = "JSON", nullable = false)
    private String qubitsJson;

    @Column(name = "params_json", columnDefinition = "JSON")
    private String paramsJson;

    @Column(name = "is_generic", nullable = false)
    private boolean isGeneric;

    @Column(name = "transaction_id", length = 100)
    private String transactionId;

    public EdCircuitOperation() {
        this.id = UUID.randomUUID().toString();
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public EdCircuit getCircuit() {
        return circuit;
    }

    public void setCircuit(EdCircuit circuit) {
        this.circuit = circuit;
    }

    public String getGateName() {
        return gateName;
    }

    public void setGateName(String gateName) {
        this.gateName = gateName;
    }

    public String getDisplayName() {
        return displayName;
    }

    public void setDisplayName(String displayName) {
        this.displayName = displayName;
    }

    public int getColumnIndex() {
        return columnIndex;
    }

    public void setColumnIndex(int columnIndex) {
        this.columnIndex = columnIndex;
    }

    public String getQubitsJson() {
        return qubitsJson;
    }

    public void setQubitsJson(String qubitsJson) {
        this.qubitsJson = qubitsJson;
    }

    public String getParamsJson() {
        return paramsJson;
    }

    public void setParamsJson(String paramsJson) {
        this.paramsJson = paramsJson;
    }

    public boolean isGeneric() {
        return isGeneric;
    }

    public void setGeneric(boolean isGeneric) {
        this.isGeneric = isGeneric;
    }

    public String getTransactionId() {
        return transactionId;
    }

    public void setTransactionId(String transactionId) {
        this.transactionId = transactionId;
    }
}
