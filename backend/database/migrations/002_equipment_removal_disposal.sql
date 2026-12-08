-- Preserve installed-unit history and add an OWNER-approved disposal record.
ALTER TABLE room_equipments
  DROP INDEX room_id,
  MODIFY COLUMN `condition` ENUM('GOOD','BROKEN','UNREPAIRABLE','REMOVED','DISPOSED') NOT NULL DEFAULT 'GOOD',
  ADD COLUMN installed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN unrepairable_reason VARCHAR(500) NULL,
  ADD COLUMN removed_at DATETIME NULL,
  ADD COLUMN removed_by INT NULL,
  ADD CONSTRAINT fk_room_equipment_removed_by FOREIGN KEY (removed_by) REFERENCES users(id),
  ADD INDEX idx_room_equipment_current (room_id, equipment_id, `condition`);

ALTER TABLE maintenance_records
  MODIFY COLUMN status ENUM('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS','REJECTED','DONE','UNREPAIRABLE') NOT NULL,
  ADD COLUMN room_equipment_id INT NULL AFTER created_by,
  ADD CONSTRAINT fk_maintenance_room_equipment FOREIGN KEY (room_equipment_id) REFERENCES room_equipments(id);

UPDATE maintenance_records m
JOIN room_equipments re ON re.room_id = m.room_id AND re.equipment_id = m.equipment_id
SET m.room_equipment_id = re.id
WHERE m.room_equipment_id IS NULL;

-- Existing room links stored quantities as a single grouped row. Expand each
-- quantity into individual room equipment records so each broken item can be
-- removed and disposed independently. For a legacy broken group, retain the
-- broken state on its original row and mark the additional units good.
CREATE TEMPORARY TABLE tmp_room_equipment_units AS SELECT * FROM room_equipments;
SET @room_equipment_unit_split_max = (SELECT COALESCE(MAX(quantity), 1) FROM tmp_room_equipment_units);
INSERT INTO room_equipments (room_id, equipment_id, quantity, `condition`, installed_at, unrepairable_reason, removed_at, removed_by)
WITH RECURSIVE unit_numbers (n) AS (
  SELECT 2
  UNION ALL
  SELECT n + 1 FROM unit_numbers
   WHERE n < @room_equipment_unit_split_max
)
SELECT src.room_id, src.equipment_id, 1,
       CASE WHEN src.condition = 'BROKEN' THEN 'GOOD' ELSE src.condition END,
       src.installed_at, NULL, NULL, NULL
  FROM tmp_room_equipment_units src JOIN unit_numbers units ON units.n <= src.quantity
 WHERE src.quantity > 1;
UPDATE room_equipments SET quantity = 1 WHERE quantity > 1;
DROP TEMPORARY TABLE tmp_room_equipment_units;

CREATE TABLE equipment_disposals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  room_equipment_id INT NOT NULL UNIQUE,
  reason VARCHAR(500) NOT NULL,
  disposal_type ENUM('SOLD','SCRAPPED','DISCARDED') NOT NULL,
  disposal_date DATE NOT NULL,
  disposal_value DECIMAL(12,0) NULL,
  status ENUM('PENDING_APPROVAL','APPROVED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  approved_by INT NULL,
  created_by INT NOT NULL,
  note VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_disposal_room_equipment FOREIGN KEY (room_equipment_id) REFERENCES room_equipments(id),
  CONSTRAINT fk_disposal_approved_by FOREIGN KEY (approved_by) REFERENCES users(id),
  CONSTRAINT fk_disposal_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  CHECK (disposal_value IS NULL OR disposal_value >= 0)
);
