package edu.uclm.tp3.common.model;

import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;

@Entity
public class QiskitCode {
    @Id
    private String name;
    @Column(length = 1000)
    private String description;
    private boolean isFunction;
    @Column(columnDefinition = "MEDIUMTEXT")
    private String code;
    private Integer qubits;
    private boolean isGeneric;
    @Column(length = 50)
    private String type;
    /** DSL expression of generic gates (source of truth for their composition). */
    @Column(name = "dsl_expression", columnDefinition = "TEXT")
    private String dslExpression;
    /** Email of the user who created the gate (null for built-in or legacy gates). */
    @Column(name = "created_by", length = 255)
    private String createdBy;
    @Column(name = "dsl_expression", columnDefinition = "TEXT")
    private String dslExpression;
    @Column(name = "created_at", insertable = false, updatable = false)
    private LocalDateTime createdAt;
    @Column(name = "updated_at", insertable = false, updatable = false)
    private LocalDateTime updatedAt;
    
    public String getName() {
        return name;
    }
    public String getDescription() {
        return description;
    }
    public boolean isFunction() {
        return isFunction;
    }
    public String getCode() {
        return code;
    }
    public boolean isGeneric() {
        return isGeneric;
    }
    public boolean getIsGeneric() {
        return isGeneric;
    }
    public String getType() {
        return type;
    }
    public void setName(String name) {
        this.name = name;
    }
    public void setDescription(String description) {
        this.description = description;
    }
    public void setFunction(boolean isFunction) {
        this.isFunction = isFunction;
    }
    public void setCode(String code) {
        this.code = code;
    }
    public void setGeneric(boolean isGeneric) {
        this.isGeneric = isGeneric;
    }
    public void setIsGeneric(boolean isGeneric) {
        this.isGeneric = isGeneric;
    }
    public void setType(String type) {
        this.type = type;
    }

    public Integer getQubits() {
        return qubits;
    }

    public void setQubits(Integer qubits) {
        this.qubits = qubits;
    }

    public String getDslExpression() {
        return dslExpression;
    }

    public void setDslExpression(String dslExpression) {
        this.dslExpression = dslExpression;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public void setCreatedBy(String createdBy) {
        this.createdBy = createdBy;
    }

    public String getDslExpression() {
        return dslExpression;
    }

    public void setDslExpression(String dslExpression) {
        this.dslExpression = dslExpression;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public LocalDateTime getUpdatedAt() {
        return updatedAt;
    }
}
