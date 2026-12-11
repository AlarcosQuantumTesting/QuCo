package edu.uclm.tp3.common.model;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;

@Entity
@Table(name = "ed_circuit")
@JsonIgnoreProperties(ignoreUnknown = true)
public class EdCircuit {
    @Id
    @Column(length = 255)
    private String name;

    private int columns;

    @Column(name = "description", columnDefinition = "TEXT")
    @JsonAlias("descritpion")
    private String description;

    @Column(name = "num_qubits", nullable = false)
    private int numQubits = 1;

    @Column(name = "created_at", insertable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "updated_at", insertable = false, updatable = false)
    private LocalDateTime updatedAt;

    @OneToMany(mappedBy = "circuit", cascade = CascadeType.ALL, orphanRemoval = true)
    @JsonIgnore
    private List<EdCircuitOperation> operations = new ArrayList<>();

    @Transient
    private List<EdQubit> qubits = new ArrayList<>();

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public int getColumns() {
        return columns;
    }

    public void setColumns(int columns) {
        this.columns = columns;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description;
    }

    public int getNumQubits() {
        return numQubits;
    }

    public void setNumQubits(int numQubits) {
        this.numQubits = numQubits;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public LocalDateTime getUpdatedAt() {
        return updatedAt;
    }

    public List<EdCircuitOperation> getOperations() {
        return operations;
    }

    public void setOperations(List<EdCircuitOperation> operations) {
        this.operations = operations;
    }

    public List<EdQubit> getQubits() {
        return qubits;
    }

    public void setQubits(List<EdQubit> qubits) {
        this.qubits = qubits;
    }
}
