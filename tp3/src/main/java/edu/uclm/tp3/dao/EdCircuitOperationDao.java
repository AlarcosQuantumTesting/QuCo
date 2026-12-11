package edu.uclm.tp3.dao;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

import edu.uclm.tp3.common.model.EdCircuitOperation;

public interface EdCircuitOperationDao extends JpaRepository<EdCircuitOperation, String> {
    List<EdCircuitOperation> findByCircuitNameOrderByColumnIndexAsc(String circuitName);
}
