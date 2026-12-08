-- Actual operating data needed by the finance reports and workflow audit.
ALTER TABLE registrations
  ADD COLUMN deposit_paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN deposit_received_by INT NULL,
  ADD CONSTRAINT fk_registration_deposit_receiver FOREIGN KEY (deposit_received_by) REFERENCES users(id);

UPDATE registrations SET deposit_paid_at = created_at, deposit_received_by = created_by;

ALTER TABLE maintenance_records
  ADD COLUMN actual_cost DECIMAL(12,0) NULL,
  ADD CONSTRAINT chk_maintenance_actual_cost CHECK (actual_cost IS NULL OR actual_cost >= 0);

CREATE TABLE contract_extensions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  contract_id INT NOT NULL,
  old_end_date DATE NOT NULL,
  new_end_date DATE NOT NULL,
  old_rent_price DECIMAL(12,0) NOT NULL,
  new_rent_price DECIMAL(12,0) NOT NULL,
  changed_by INT NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (new_end_date > old_end_date),
  CHECK (old_rent_price >= 0 AND new_rent_price >= 0),
  FOREIGN KEY (contract_id) REFERENCES contracts(id),
  FOREIGN KEY (changed_by) REFERENCES users(id)
);

CREATE TABLE termination_equipment_checks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  termination_id INT NOT NULL,
  room_equipment_id INT NOT NULL,
  condition_at_check ENUM('GOOD','BROKEN','UNREPAIRABLE') NOT NULL,
  notes VARCHAR(500),
  checked_by INT NOT NULL,
  checked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_termination_equipment_check (termination_id, room_equipment_id),
  FOREIGN KEY (termination_id) REFERENCES terminations(id),
  FOREIGN KEY (room_equipment_id) REFERENCES room_equipments(id),
  FOREIGN KEY (checked_by) REFERENCES users(id)
);
