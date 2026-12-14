package edu.uclm.tp3.dao;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

import edu.uclm.tp3.common.model.QiskitCode;

public interface QiskitCodeDao extends JpaRepository<QiskitCode, String> {
    List<QiskitCode> findByTypeIgnoreCase(String type);

    List<QiskitCode> findByCreatedByIgnoreCase(String createdBy);
}
