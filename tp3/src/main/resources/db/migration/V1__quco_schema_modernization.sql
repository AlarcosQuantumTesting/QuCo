-- ============================================================================
-- QuCo MySQL Schema Modernization (V1)
-- Preserves 100% of existing data while adding referential integrity,
-- indexes, audit timestamps, DSL dependency tracking, and sparse circuit ops.
-- ============================================================================

-- 1. Harden qiskit_code catalog (assumes dsl_expression TEXT DEFAULT NULL is present;
--    if migrating a fresh legacy dump, also add: ADD COLUMN `dsl_expression` TEXT DEFAULT NULL)
ALTER TABLE `qiskit_code`
  MODIFY COLUMN `code` MEDIUMTEXT,
  ADD COLUMN `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD INDEX `idx_qiskit_code_type` (`type`),
  ADD CONSTRAINT `chk_qiskit_code_type` CHECK (`type` IN ('custom', 'generic', 'genericBasic'));

-- 2. Relational dependency graph between generic/DSL gates
CREATE TABLE IF NOT EXISTS `gate_dependency` (
  `parent_gate` VARCHAR(255) NOT NULL,
  `child_gate`  VARCHAR(255) NOT NULL,
  PRIMARY KEY (`parent_gate`, `child_gate`),
  KEY `idx_gate_dep_child` (`child_gate`),
  CONSTRAINT `fk_gate_dep_parent` FOREIGN KEY (`parent_gate`)
    REFERENCES `qiskit_code` (`name`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_gate_dep_child` FOREIGN KEY (`child_gate`)
    REFERENCES `qiskit_code` (`name`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Modernize ed_circuit and introduce sparse ed_circuit_operation storage
ALTER TABLE `ed_circuit`
  CHANGE COLUMN `descritpion` `description` TEXT,
  ADD COLUMN `num_qubits` INT NOT NULL DEFAULT 1,
  ADD COLUMN `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS `ed_circuit_operation` (
  `id` VARCHAR(36) NOT NULL,
  `circuit_name` VARCHAR(255) NOT NULL,
  `gate_name` VARCHAR(255) DEFAULT NULL,
  `display_name` VARCHAR(255) NOT NULL,
  `column_index` INT NOT NULL,
  `qubits_json` JSON NOT NULL,
  `params_json` JSON DEFAULT NULL,
  `is_generic` TINYINT(1) NOT NULL DEFAULT 0,
  `transaction_id` VARCHAR(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ed_op_circuit_col` (`circuit_name`, `column_index`),
  KEY `idx_ed_op_gate` (`gate_name`),
  CONSTRAINT `fk_ed_op_circuit` FOREIGN KEY (`circuit_name`)
    REFERENCES `ed_circuit` (`name`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_ed_op_gate` FOREIGN KEY (`gate_name`)
    REFERENCES `qiskit_code` (`name`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Referential integrity and PK on transpilation tables
ALTER TABLE `transpilation_backends`
  ADD PRIMARY KEY (`transpilation_work_id`, `backends`),
  ADD INDEX `idx_transp_backends_name` (`backends`),
  ADD CONSTRAINT `fk_transp_backends_backend` FOREIGN KEY (`backends`)
    REFERENCES `backend` (`name`) ON UPDATE CASCADE;

ALTER TABLE `transpiled_circuit`
  ADD INDEX `idx_transp_circuit_backend` (`backend`),
  ADD CONSTRAINT `fk_transp_circuit_backend` FOREIGN KEY (`backend`)
    REFERENCES `backend` (`name`) ON UPDATE CASCADE;

-- 5. Tighten expression.type and add query indexes
ALTER TABLE `expression`
  MODIFY COLUMN `type` VARCHAR(50) DEFAULT NULL,
  ADD INDEX `idx_expression_type` (`type`);

ALTER TABLE `quco_request`
  ADD INDEX `idx_quco_request_time` (`time`),
  ADD INDEX `idx_quco_request_uri` (`uri`(100));

-- Note: After migrating all non-'I' operations from ed_qubit/ed_gate into
-- ed_circuit_operation and verifying row counts, drop legacy dense tables:
--   DROP TABLE IF EXISTS `ed_gate`;
--   DROP TABLE IF EXISTS `ed_qubit`;
