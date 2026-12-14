-- Adds the creator of each gate to the qiskit_code table.
-- (dsl_expression TEXT already existed in the quco database and is now mapped by QiskitCode.)
-- Run once against the quco database BEFORE deploying the backend that maps this column.
ALTER TABLE qiskit_code
  ADD COLUMN created_by VARCHAR(255) NULL;

CREATE INDEX idx_qiskit_code_created_by ON qiskit_code (created_by);
