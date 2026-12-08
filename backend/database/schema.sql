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
  status       ENUM('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS','REJECTED','DONE','UNREPAIRABLE') NOT NULL,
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
