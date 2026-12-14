package edu.uclm.tp3.common.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

@Entity
@Table(name = "gate_dependency")
@IdClass(GateDependencyId.class)
public class GateDependency {
    @Id
    @Column(name = "parent_gate", length = 255, nullable = false)
    private String parentGate;

    @Id
    @Column(name = "child_gate", length = 255, nullable = false)
    private String childGate;

    public GateDependency() {
    }

    public GateDependency(String parentGate, String childGate) {
        this.parentGate = parentGate;
        this.childGate = childGate;
    }

    public String getParentGate() {
        return parentGate;
    }

    public void setParentGate(String parentGate) {
        this.parentGate = parentGate;
    }

    public String getChildGate() {
        return childGate;
    }

    public void setChildGate(String childGate) {
        this.childGate = childGate;
    }
}
