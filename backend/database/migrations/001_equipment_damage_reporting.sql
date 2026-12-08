-- Upgrade existing Room Rental Management databases for damage reporting.
ALTER TABLE maintenance_records
  MODIFY COLUMN status ENUM('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS','REJECTED','DONE') NOT NULL,
  ADD COLUMN reporter_id INT NULL AFTER created_by,
  ADD COLUMN severity ENUM('LOW','MEDIUM','HIGH') NULL AFTER reporter_id,
  ADD COLUMN rejection_reason VARCHAR(500) NULL AFTER severity,
  ADD COLUMN reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER created_at,
  ADD CONSTRAINT fk_maintenance_reporter FOREIGN KEY (reporter_id) REFERENCES users(id),
  ADD INDEX idx_maintenance_equipment_status (room_id, equipment_id, status),
  ADD INDEX idx_maintenance_reported_at (reported_at);

UPDATE maintenance_records SET reporter_id = created_by WHERE reporter_id IS NULL;
UPDATE maintenance_records SET reported_at = created_at;
