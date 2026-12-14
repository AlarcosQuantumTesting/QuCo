package edu.uclm.tp3.common.model;

import java.io.Serializable;
import java.util.Objects;

public class GateDependencyId implements Serializable {
    private static final long serialVersionUID = 1L;

    private String parentGate;
    private String childGate;

    public GateDependencyId() {
    }

    public GateDependencyId(String parentGate, String childGate) {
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

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof GateDependencyId that)) return false;
        return Objects.equals(parentGate, that.parentGate) && Objects.equals(childGate, that.childGate);
    }

    @Override
    public int hashCode() {
        return Objects.hash(parentGate, childGate);
    }
}
