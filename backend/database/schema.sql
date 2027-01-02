-- =====================================================================
-- HỆ THỐNG QUẢN LÝ PHÒNG TRỌ - LƯỢC ĐỒ CƠ SỞ DỮ LIỆU (MySQL 8.0 / TiDB)
-- Chạy bằng: npm run db:init  (script tự tạo database theo DB_NAME)
-- Lưu ý: TiDB mặc định bỏ qua CHECK, nên backend cũng kiểm tra lại
-- toàn bộ các quy tắc này ở tầng nghiệp vụ.
-- =====================================================================
DROP TABLE IF EXISTS termination_equipment_checks, terminations, payments, invoice_details, invoices, equipment_disposals,
  contract_services, contract_extensions, contracts, registrations, services,
  maintenance_records, room_equipments, equipments, rooms, tenants, users;

-- 1. Người dùng hệ thống: Chủ trọ (OWNER) và Nhân viên (STAFF)
CREATE TABLE users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name     VARCHAR(150) NOT NULL,
  phone         VARCHAR(15),
  address       VARCHAR(255),
  gender        ENUM('MALE','FEMALE','OTHER'),
  position      VARCHAR(50),
  hired_date    DATE,
  role          ENUM('OWNER','STAFF') NOT NULL DEFAULT 'STAFF',
  status        ENUM('ACTIVE','LOCKED') NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Khách thuê
CREATE TABLE tenants (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  full_name         VARCHAR(150) NOT NULL,
  date_of_birth     DATE,
  gender            ENUM('MALE','FEMALE','OTHER'),
  identity_number   VARCHAR(20)  NOT NULL UNIQUE,
  phone             VARCHAR(15)  NOT NULL,
  email             VARCHAR(100),
  hometown          VARCHAR(255),
  permanent_address VARCHAR(255),
  occupation        VARCHAR(100),
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Phòng trọ
CREATE TABLE rooms (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  room_code     VARCHAR(20)   NOT NULL UNIQUE,
  floor         INT           NOT NULL DEFAULT 1,
  area          DECIMAL(6,2)  NOT NULL,
  price         DECIMAL(12,0) NOT NULL,
  max_occupants INT           NOT NULL DEFAULT 4,
  description   VARCHAR(500),
  status        ENUM('AVAILABLE','OCCUPIED','MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (area > 0),
  CHECK (price >= 0),
  CHECK (max_occupants BETWEEN 1 AND 10)
);

-- 4. Danh mục thiết bị + tồn kho (kho thiết bị)
CREATE TABLE equipments (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(100) NOT NULL UNIQUE,
  unit           VARCHAR(20)  NOT NULL DEFAULT 'cái',
  stock_quantity INT NOT NULL DEFAULT 0,
  CHECK (stock_quantity >= 0)
);

-- 5. Thiết bị đặt trong từng phòng
CREATE TABLE room_equipments (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  room_id      INT NOT NULL,
  equipment_id INT NOT NULL,
  quantity     INT NOT NULL DEFAULT 1,
  `condition`  ENUM('GOOD','BROKEN','UNREPAIRABLE','REMOVED','DISPOSED') NOT NULL DEFAULT 'GOOD',
  installed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  unrepairable_reason VARCHAR(500),
  removed_at DATETIME,
  removed_by INT,
  CHECK (quantity > 0),
  FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
  FOREIGN KEY (equipment_id) REFERENCES equipments(id),
  FOREIGN KEY (removed_by) REFERENCES users(id),
  INDEX idx_room_equipment_current (room_id, equipment_id, `condition`)
);

-- 6. Phiếu sửa chữa thiết bị (kiểm tra định kỳ hoặc khách báo hỏng)
CREATE TABLE maintenance_records (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  room_id      INT NOT NULL,
  equipment_id INT,
  source       ENUM('PERIODIC','TENANT_REPORT') NOT NULL,
  description  VARCHAR(500) NOT NULL,
  cost         DECIMAL(12,0) NOT NULL DEFAULT 0,
  used_from_stock INT NOT NULL DEFAULT 0,
  status       ENUM('PENDING_APPROVAL','APPROVED','DONE') NOT NULL,
  created_by   INT NOT NULL,
  room_equipment_id INT,
  reporter_id  INT,
  severity     ENUM('LOW','MEDIUM','HIGH'),
  rejection_reason VARCHAR(500),
  actual_cost DECIMAL(12,0),
  approved_by  INT,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reported_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME,
  CHECK (cost >= 0),
  CHECK (actual_cost IS NULL OR actual_cost >= 0),
  CHECK (used_from_stock >= 0),
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  FOREIGN KEY (room_equipment_id) REFERENCES room_equipments(id),
  FOREIGN KEY (equipment_id) REFERENCES equipments(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (reporter_id) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);
CREATE INDEX idx_maintenance_equipment_status ON maintenance_records (room_id, equipment_id, status);
CREATE INDEX idx_maintenance_reported_at ON maintenance_records (reported_at);

CREATE TABLE equipment_disposals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  room_equipment_id INT NOT NULL UNIQUE,
  reason VARCHAR(500) NOT NULL,
  disposal_type ENUM('SOLD','SCRAPPED','DISCARDED') NOT NULL,
  disposal_date DATE NOT NULL,
  disposal_value DECIMAL(12,0),
  status ENUM('PENDING_APPROVAL','APPROVED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  approved_by INT,
  created_by INT NOT NULL,
  note VARCHAR(500),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (room_equipment_id) REFERENCES room_equipments(id),
  FOREIGN KEY (approved_by) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  CHECK (disposal_value IS NULL OR disposal_value >= 0)
);

-- 7. Dịch vụ (điện, nước, internet, cáp TV...)
CREATE TABLE services (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(100) NOT NULL UNIQUE,
  unit       VARCHAR(20)  NOT NULL,
  unit_price DECIMAL(12,0) NOT NULL,
  type       ENUM('METERED','FIXED') NOT NULL,   -- METERED: tính theo chỉ số; FIXED: cố định theo tháng
  status     ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  CHECK (unit_price >= 0)
);

-- 8. Phiếu đăng ký thuê phòng
CREATE TABLE registrations (
  id                 INT AUTO_INCREMENT PRIMARY KEY,
  code               VARCHAR(20) NOT NULL UNIQUE,
  tenant_id          INT NOT NULL,
  room_id            INT NOT NULL,
  num_occupants      INT NOT NULL DEFAULT 1,
  deposit_amount     DECIMAL(12,0) NOT NULL,
  deposit_paid_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deposit_received_by INT,
  desired_start_date DATE NOT NULL,
  note               VARCHAR(500),
  status             ENUM('PENDING','CONTRACTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  created_by         INT NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (deposit_amount >= 0),
  CHECK (num_occupants >= 1),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (deposit_received_by) REFERENCES users(id)
);

-- 9. Hợp đồng thuê phòng
CREATE TABLE contracts (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  code            VARCHAR(20) NOT NULL UNIQUE,
  registration_id INT UNIQUE,
  room_id         INT NOT NULL,
  tenant_id       INT NOT NULL,
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  rent_price      DECIMAL(12,0) NOT NULL,   -- giá chốt tại thời điểm ký
  deposit_amount  DECIMAL(12,0) NOT NULL,
  num_occupants   INT NOT NULL DEFAULT 1,
  status          ENUM('PENDING_APPROVAL','ACTIVE','ENDED','CANCELLED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  created_by      INT NOT NULL,
  approved_by     INT,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Một phòng chỉ có tối đa một hợp đồng đang chờ duyệt / hiệu lực
  open_room_id    INT AS (IF(status IN ('PENDING_APPROVAL','ACTIVE'), room_id, NULL)) STORED,
  UNIQUE KEY uq_contract_open_room (open_room_id),
  CHECK (end_date > start_date),
  CHECK (rent_price >= 0 AND deposit_amount >= 0),
  FOREIGN KEY (registration_id) REFERENCES registrations(id),
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE contract_extensions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  contract_id INT NOT NULL,
  old_end_date DATE NOT NULL,
  new_start_date DATE NULL,   -- ngày bắt đầu kỳ gia hạn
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

-- 10. Dịch vụ cố định mà hợp đồng đăng ký sử dụng (Internet, cáp TV...)
CREATE TABLE contract_services (
  contract_id INT NOT NULL,
  service_id  INT NOT NULL,
  PRIMARY KEY (contract_id, service_id),
  FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE,
  FOREIGN KEY (service_id) REFERENCES services(id)
);

-- 11. Hóa đơn (hằng tháng hoặc tất toán)
CREATE TABLE invoices (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  code         VARCHAR(30) NOT NULL UNIQUE,
  contract_id  INT NOT NULL,
  type         ENUM('MONTHLY','SETTLEMENT') NOT NULL DEFAULT 'MONTHLY',
  period       CHAR(7),                      -- 'YYYY-MM' cho hóa đơn tháng
  issue_date   DATE NOT NULL,
  due_date     DATE NOT NULL,
  total_amount DECIMAL(14,0) NOT NULL DEFAULT 0,
  status       ENUM('UNPAID','PARTIAL','PAID','CANCELLED') NOT NULL DEFAULT 'UNPAID',
  created_by   INT NOT NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_invoice_period (contract_id, type, period),
  CHECK (due_date >= issue_date),
  FOREIGN KEY (contract_id) REFERENCES contracts(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- 12. Chi tiết hóa đơn
CREATE TABLE invoice_details (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  invoice_id  INT NOT NULL,
  service_id  INT,                            -- NULL: tiền phòng, bồi thường, khấu trừ cọc
  description VARCHAR(255) NOT NULL,
  old_index   DECIMAL(10,1),
  new_index   DECIMAL(10,1),
  quantity    DECIMAL(10,2) NOT NULL,
  unit_price  DECIMAL(12,0) NOT NULL,         -- đơn giá chốt tại thời điểm lập hóa đơn
  amount      DECIMAL(14,0) AS (ROUND(quantity * unit_price)) STORED,
  CHECK (quantity >= 0),
  CHECK (new_index IS NULL OR old_index IS NULL OR new_index >= old_index),
  FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  FOREIGN KEY (service_id) REFERENCES services(id)
);

-- 13. Thanh toán (số âm = hoàn tiền cho khách)
CREATE TABLE payments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  invoice_id  INT NOT NULL,
  amount      DECIMAL(14,0) NOT NULL,
  method      ENUM('CASH','BANK_TRANSFER') NOT NULL DEFAULT 'CASH',
  paid_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note        VARCHAR(255),
  received_by INT NOT NULL,
  CHECK (amount <> 0),
  FOREIGN KEY (invoice_id) REFERENCES invoices(id),
  FOREIGN KEY (received_by) REFERENCES users(id)
);

-- 14. Trả phòng / biên bản kết thúc hợp đồng
CREATE TABLE terminations (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  contract_id           INT NOT NULL UNIQUE,
  settlement_invoice_id INT UNIQUE,
  move_out_date         DATE NOT NULL,
  equipment_note        VARCHAR(500),
  damage_fee            DECIMAL(12,0) NOT NULL DEFAULT 0,
  status                ENUM('PENDING_APPROVAL','APPROVED','COMPLETED','REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  created_by            INT NOT NULL,
  approved_by           INT,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at          DATETIME,
  CHECK (damage_fee >= 0),
  FOREIGN KEY (contract_id) REFERENCES contracts(id),
  FOREIGN KEY (settlement_invoice_id) REFERENCES invoices(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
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

CREATE INDEX idx_invoices_status ON invoices(status);
CREATE INDEX idx_payments_paid_at ON payments(paid_at);
CREATE INDEX idx_contracts_status ON contracts(status);

// Seed database

INSERT INTO users (username, password_hash, full_name, role, status)
VALUES
(
  'chutro',
  'scrypt$6175adfc857d3ce95485a63c22e68a37$4db05f11eddf41ddc2ef2ef6c0f0c13a720ecf9b93db79fed9633148b031adb63ae62ab0170ba6bb2d3b64b15e296d4caff52a36730f1145b92bc6bfa317349e',
  'Phạm Thị Hoa', 'OWNER', 'ACTIVE'
),
(
  'nhanvien1',
  'scrypt$b05bf0c86335f3c25957733e6a853f61$b1ce9a3fb371f9780b9c79d14c411175c4712e723027127c1edec9b905fd9fa0930838562ac303ef8cfd838c78a78205457c954045977f7672fa845edaba0f21',
  'Nguyễn Thành Nam', 'STAFF', 'ACTIVE'
),
(
  'nhanvien2',
  'scrypt$7bdacd52d8805afce8b08ca0b90e066d$e03ecb31c56d392c29a288b1a5fe1d0528da4fb1b857c7b1f87cf2b2a1f7141a276f5a8e26a48fb3f6e06a5c96d5f8dbf180f3703724ce5ec332ad72c2fee6c9',
  'Nguyễn Thị Lan', 'STAFF', 'ACTIVE'
)
ON DUPLICATE KEY UPDATE
  password_hash = VALUES(password_hash),
  full_name = VALUES(full_name),
  role = VALUES(role),
  status = VALUES(status);

INSERT INTO tenants
  (full_name, date_of_birth, gender, identity_number, phone, email, hometown, permanent_address, occupation)
VALUES
  ('Trần Văn An',     '2000-05-12', 'MALE',   '001200012345', '0901000001', 'an.tran@example.com', 'Nam Định',  'Xã Hải Hậu, Nam Định', 'Nhân viên văn phòng'),
  ('Lê Thị Bình',     '2002-09-20', 'FEMALE', '001302023456', '0901000002', NULL,                  'Thái Bình', 'TP Thái Bình',         'Sinh viên'),
  ('Hoàng Minh Cường','1998-01-03', 'MALE',   '001098034567', '0901000003', NULL,                  'Nghệ An',   'TP Vinh, Nghệ An',     'Kỹ sư'),
  ('Phạm Thu Dung',   '2001-11-30', 'FEMALE', '001301045678', '0901000004', NULL,                  'Hải Phòng', 'Lê Chân, Hải Phòng',   'Giáo viên')
ON DUPLICATE KEY UPDATE
  full_name = VALUES(full_name),
  phone = VALUES(phone),
  occupation = VALUES(occupation);


  START TRANSACTION;

-- 4 phòng mẫu
INSERT IGNORE INTO rooms (room_code, floor, area, price, max_occupants, description)
VALUES
  ('P101', 1, 20, 2500000, 3, 'Phòng mẫu 101'),
  ('P102', 1, 25, 2800000, 4, 'Phòng mẫu 102'),
  ('P201', 2, 20, 2800000, 3, 'Phòng mẫu 201'),
  ('P202', 2, 25, 3100000, 4, 'Phòng mẫu 202');

-- Dịch vụ cố định dùng trong hóa đơn
INSERT IGNORE INTO services (name, unit, unit_price, type, status)
VALUES ('Mạng Internet', 'tháng', 150000, 'FIXED', 'ACTIVE');

-- 4 khách mẫu
INSERT IGNORE INTO tenants
  (full_name, date_of_birth, gender, identity_number, phone, email, hometown, permanent_address, occupation)
VALUES
  ('Trần Văn An',      '2000-05-12', 'MALE',   '001200012345', '0901000001', 'an.tran@example.com', 'Nam Định',  'Xã Hải Hậu, Nam Định', 'Nhân viên văn phòng'),
  ('Lê Thị Bình',      '2002-09-20', 'FEMALE', '001302023456', '0901000002', NULL,                  'Thái Bình', 'TP Thái Bình',         'Sinh viên'),
  ('Hoàng Minh Cường', '1998-01-03', 'MALE',   '001098034567', '0901000003', NULL,                  'Nghệ An',   'TP Vinh, Nghệ An',     'Kỹ sư'),
  ('Phạm Thu Dung',    '2001-11-30', 'FEMALE', '001301045678', '0901000004', NULL,                  'Hải Phòng', 'Lê Chân, Hải Phòng',   'Giáo viên');

-- Phiếu đặt cọc, liên kết khách và phòng
INSERT IGNORE INTO registrations
  (code, tenant_id, room_id, num_occupants, deposit_amount, deposit_paid_at,
   deposit_received_by, desired_start_date, note, status, created_by)
SELECT CONCAT('PDK-SEED-', LPAD(s.n, 3, '0')),
       t.id, r.id, 1, r.price, NOW(), u.id, CURDATE(),
       'Dữ liệu mẫu liên kết workflow', 'PENDING', u.id
FROM (
  SELECT 1 AS n, '001200012345' AS identity_number, 'P101' AS room_code
  UNION ALL SELECT 2, '001302023456', 'P102'
  UNION ALL SELECT 3, '001098034567', 'P201'
  UNION ALL SELECT 4, '001301045678', 'P202'
) s
JOIN tenants t ON t.identity_number = s.identity_number
JOIN rooms r ON r.room_code = s.room_code
JOIN users u ON u.username = 'nhanvien1';

-- Hợp đồng đang hiệu lực, nhân viên lập và chủ trọ duyệt
INSERT IGNORE INTO contracts
  (code, registration_id, room_id, tenant_id, start_date, end_date, rent_price,
   deposit_amount, num_occupants, status, created_by, approved_by)
SELECT CONCAT('HDTP-SEED-', LPAD(s.n, 3, '0')),
       g.id, g.room_id, g.tenant_id, CURDATE(), DATE_ADD(CURDATE(), INTERVAL 12 MONTH),
       r.price, g.deposit_amount, 1, 'ACTIVE', staff.id, owner.id
FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
) s
JOIN registrations g ON g.code = CONCAT('PDK-SEED-', LPAD(s.n, 3, '0'))
JOIN rooms r ON r.id = g.room_id
JOIN users staff ON staff.username = 'nhanvien1'
JOIN users owner ON owner.username = 'chutro';

UPDATE registrations
SET status = 'CONTRACTED'
WHERE code IN ('PDK-SEED-001', 'PDK-SEED-002', 'PDK-SEED-003', 'PDK-SEED-004');

UPDATE rooms r
JOIN contracts c ON c.room_id = r.id AND c.status = 'ACTIVE'
SET r.status = 'OCCUPIED'
WHERE c.code LIKE 'HDTP-SEED-%';

-- Gắn dịch vụ Internet vào hợp đồng
INSERT IGNORE INTO contract_services (contract_id, service_id)
SELECT c.id, s.id
FROM contracts c
JOIN services s ON s.name = 'Mạng Internet'
WHERE c.code LIKE 'HDTP-SEED-%';

-- Hóa đơn tháng hiện tại
INSERT IGNORE INTO invoices
  (code, contract_id, type, period, issue_date, due_date, total_amount, status, created_by)
SELECT CONCAT('HD-SEED-', LPAD(n.n, 3, '0')),
       c.id, 'MONTHLY', DATE_FORMAT(CURDATE(), '%Y-%m'),
       CURDATE(), DATE_ADD(CURDATE(), INTERVAL 10 DAY), 0, 'UNPAID', u.id
FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
) n
JOIN contracts c ON c.code = CONCAT('HDTP-SEED-', LPAD(n.n, 3, '0'))
JOIN users u ON u.username = 'nhanvien1';

-- Chi tiết tiền phòng
INSERT INTO invoice_details (invoice_id, description, quantity, unit_price)
SELECT i.id, 'Tiền phòng tháng hiện tại', 1, r.price
FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
) x
JOIN invoices i ON i.code = CONCAT('HD-SEED-', LPAD(x.n, 3, '0'))
JOIN contracts c ON c.id = i.contract_id
JOIN rooms r ON r.id = c.room_id
WHERE NOT EXISTS (
  SELECT 1 FROM invoice_details d
  WHERE d.invoice_id = i.id AND d.description = 'Tiền phòng tháng hiện tại'
);

-- Chi tiết Internet
INSERT INTO invoice_details (invoice_id, service_id, description, quantity, unit_price)
SELECT i.id, s.id, 'Mạng Internet', 1, s.unit_price
FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
) x
JOIN invoices i ON i.code = CONCAT('HD-SEED-', LPAD(x.n, 3, '0'))
JOIN services s ON s.name = 'Mạng Internet'
WHERE NOT EXISTS (
  SELECT 1 FROM invoice_details d
  WHERE d.invoice_id = i.id AND d.service_id = s.id
);

-- Cập nhật tổng hóa đơn, ghi nhận thanh toán đủ một lần
UPDATE invoices i
SET i.total_amount = (
  SELECT COALESCE(SUM(d.amount), 0)
  FROM invoice_details d
  WHERE d.invoice_id = i.id
)
WHERE i.code LIKE 'HD-SEED-%';

INSERT INTO payments (invoice_id, amount, method, paid_at, note, received_by)
SELECT i.id, i.total_amount, 'BANK_TRANSFER', NOW(), 'Thanh toán mẫu', u.id
FROM invoices i
JOIN users u ON u.username = 'nhanvien1'
WHERE i.code LIKE 'HD-SEED-%'
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id = i.id);

UPDATE invoices
SET status = 'PAID'
WHERE code LIKE 'HD-SEED-%';

COMMIT;