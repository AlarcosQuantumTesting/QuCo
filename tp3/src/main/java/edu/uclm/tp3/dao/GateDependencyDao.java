package edu.uclm.tp3.dao;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

import edu.uclm.tp3.common.model.GateDependency;
import edu.uclm.tp3.common.model.GateDependencyId;

public interface GateDependencyDao extends JpaRepository<GateDependency, GateDependencyId> {
    List<GateDependency> findByParentGate(String parentGate);
    List<GateDependency> findByChildGate(String childGate);
    void deleteByParentGate(String parentGate);
}
