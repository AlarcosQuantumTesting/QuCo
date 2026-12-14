package edu.uclm.tp3.common.model;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public class EdQubit {
    private String id;

    private List<EdGate> gates = new ArrayList<>();

    public EdQubit() {
        this.id = UUID.randomUUID().toString();
    }

    public List<EdGate> getGates() {
        return gates;
    }

    public void setGates(List<EdGate> gates) {
        this.gates = gates;
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }
}
