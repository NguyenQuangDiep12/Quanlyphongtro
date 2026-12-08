// Khởi tạo cơ sở dữ liệu: tạo database, chạy schema.sql và nạp dữ liệu mẫu.
// Chạy: npm run db:init   (dùng được cho cả MySQL local và TiDB Cloud)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');
const { connectionOptions } = require('../src/db');
const { hashPassword } = require('../src/utils/security');
const billing = require('../src/services/billing');

async function main() {
  const dbName = config.db.database;
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('DB_NAME chỉ được gồm chữ, số và dấu _');

  const conn = await mysql.createConnection(connectionOptions({ database: undefined, multipleStatements: true }));
  console.log(`Kết nối ${config.db.host}:${config.db.port} thành công.`);
  await conn.query("SET time_zone = '+07:00'");
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${dbName}\``);

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await conn.query(schema);
  console.log('Đã tạo 14 bảng.');

  await seed(conn);
  console.log('Đã nạp dữ liệu mẫu.');
  console.log('Tài khoản: chutro / 123456 (Chủ trọ), nhanvien1 / 123456 (Nhân viên)');
  await conn.end();
}

async function seed(conn) {
  const pw = hashPassword('123456');
  await conn.query(
    `INSERT INTO users (username, password_hash, full_name, phone, address, gender, position, hired_date, role) VALUES
     ('chutro',    ?, 'Phạm Thị Hoa',     '0912345678', 'Số 10, ngõ An Sơn, Đại La, Hà Nội', 'FEMALE', 'Chủ trọ',   '2020-01-01', 'OWNER'),
     ('nhanvien1', ?, 'Nguyễn Thành Nam', '0987654321', 'Minh Khai, Hà Nội',                'MALE',   'Nhân viên', '2023-03-01', 'STAFF'),
     ('nhanvien2', ?, 'Nguyễn Thị Lan',   '0977111222', 'Định Công, Hà Nội',                'FEMALE', 'Nhân viên', '2024-06-15', 'STAFF')`,
    [pw, pw, pw],
  );

  const rooms = [];
  for (const floor of [1, 2, 3]) {
    for (let n = 1; n <= 4; n++) {
      const price = floor === 1 ? 2500000 : floor === 2 ? 2800000 : 3000000;
      rooms.push([`P${floor}0${n}`, floor, n % 2 ? 20 : 25, price + (n % 2 ? 0 : 300000), n % 2 ? 3 : 4,
        `Phòng tầng ${floor}, có vệ sinh khép kín`]);
    }
  }
  await conn.query('INSERT INTO rooms (room_code, floor, area, price, max_occupants, description) VALUES ?', [rooms]);
  await conn.query("UPDATE rooms SET status = 'MAINTENANCE' WHERE room_code = 'P304'");

  await conn.query(
    `INSERT INTO equipments (name, unit, stock_quantity) VALUES
     ('Bóng đèn', 'cái', 20), ('Quạt trần', 'cái', 4), ('Điều hòa', 'bộ', 2),
     ('Bình nóng lạnh', 'cái', 3), ('Giường', 'cái', 2), ('Tủ quần áo', 'cái', 2)`,
  );
  // Mỗi phòng: 2 bóng đèn, 1 quạt, 1 giường, 1 tủ, 1 bình nóng lạnh; tầng 3 có điều hòa
  await conn.query(
    `INSERT INTO room_equipments (room_id, equipment_id, quantity)
     SELECT r.id, e.id, 1
       FROM rooms r JOIN equipments e
       JOIN (SELECT 1 AS unit_no UNION ALL SELECT 2) units
      WHERE (e.name IN ('Bóng đèn','Quạt trần','Giường','Tủ quần áo','Bình nóng lạnh')
         OR (e.name = 'Điều hòa' AND r.floor = 3))
        AND units.unit_no <= CASE e.name WHEN 'Bóng đèn' THEN 2 ELSE 1 END`,
  );

  await conn.query(
    `INSERT INTO services (name, unit, unit_price, type) VALUES
     ('Điện', 'kWh', 3000, 'METERED'), ('Nước', 'm3', 10000, 'METERED'),
     ('Mạng Internet', 'tháng', 150000, 'FIXED'), ('Cáp TiVi', 'tháng', 150000, 'FIXED')`,
  );

  await conn.query(
    `INSERT INTO tenants (full_name, date_of_birth, gender, identity_number, phone, email, hometown, permanent_address, occupation) VALUES
     ('Trần Văn An',    '2000-05-12', 'MALE',   '001200012345', '0901000001', 'an.tran@example.com', 'Nam Định',  'Xã Hải Hậu, Nam Định',     'Nhân viên văn phòng'),
     ('Lê Thị Bình',    '2002-09-20', 'FEMALE', '001302023456', '0901000002', NULL,                  'Thái Bình', 'TP Thái Bình',             'Sinh viên'),
     ('Hoàng Minh Cường','1998-01-03', 'MALE',  '001098034567', '0901000003', NULL,                  'Nghệ An',   'TP Vinh, Nghệ An',         'Kỹ sư'),
     ('Phạm Thu Dung',  '2001-11-30', 'FEMALE', '001301045678', '0901000004', NULL,                  'Hải Phòng', 'Lê Chân, Hải Phòng',       'Giáo viên'),
     ('Vũ Đức Em',      '2003-07-07', 'MALE',   '001203056789', '0901000005', NULL,                  'Hà Nam',    'Phủ Lý, Hà Nam',           'Sinh viên')`,
  );

  // 3 hợp đồng đang hiệu lực: (khách, phòng, số người)
  const deals = [[1, 'P101', 2], [2, 'P102', 3], [3, 'P201', 1]];
  for (const [tenantId, roomCode, people] of deals) {
    const [[room]] = await conn.query('SELECT * FROM rooms WHERE room_code = ?', [roomCode]);
    const [reg] = await conn.query(
      `INSERT INTO registrations (code, tenant_id, room_id, num_occupants, deposit_amount, deposit_paid_at, deposit_received_by, desired_start_date, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, '2026-08-25 09:00:00', 2, '2026-09-01', 'CONTRACTED', 2, '2026-08-25 09:00:00')`,
      [billing.tempCode(), tenantId, room.id, people, room.price],
    );
    await billing.assignCode(conn, 'registrations', reg.insertId, 'PDK');
    const [ct] = await conn.query(
      `INSERT INTO contracts (code, registration_id, room_id, tenant_id, start_date, end_date, rent_price, deposit_amount,
                              num_occupants, status, created_by, approved_by, created_at)
       VALUES (?, ?, ?, ?, '2026-09-01', '2027-08-31', ?, ?, ?, 'ACTIVE', 2, 1, '2026-08-26 10:00:00')`,
      [billing.tempCode(), reg.insertId, room.id, tenantId, room.price, room.price, people],
    );
    await billing.assignCode(conn, 'contracts', ct.insertId, 'HDTP');
    await conn.query("INSERT INTO contract_services (contract_id, service_id) SELECT ?, id FROM services WHERE name = 'Mạng Internet'", [ct.insertId]);
    await conn.query("UPDATE rooms SET status = 'OCCUPIED' WHERE id = ?", [room.id]);

    // Hóa đơn tháng 09 và 10/2026
    let elec = 1000 + tenantId * 100, water = 50 + tenantId * 10;
    for (const period of ['2026-09', '2026-10']) {
      const newElec = elec + 80 + tenantId * 15, newWater = water + 4 + tenantId;
      const lines = [
        { description: `Tiền phòng tháng ${period.slice(5)}/${period.slice(0, 4)}`, quantity: 1, unit_price: room.price },
        { service_id: 1, description: `Điện (${elec} → ${newElec} kWh)`, old_index: elec, new_index: newElec, quantity: newElec - elec, unit_price: 3000 },
        { service_id: 2, description: `Nước (${water} → ${newWater} m3)`, old_index: water, new_index: newWater, quantity: newWater - water, unit_price: 10000 },
        { service_id: 3, description: 'Mạng Internet', quantity: 1, unit_price: 150000 },
      ];
      const [y, m] = period.split('-').map(Number);
      const issue = `${y}-${String(m + 1).padStart(2, '0')}-01`;
      const inv = await billing.insertInvoice(conn, {
        contract_id: ct.insertId, type: 'MONTHLY', period, issue_date: issue,
        due_date: `${y}-${String(m + 1).padStart(2, '0')}-10`, created_by: 2, lines,
      });
      await conn.query(
        "INSERT INTO payments (invoice_id, amount, method, paid_at, received_by) VALUES (?, ?, 'CASH', ?, 2)",
        [inv.id, inv.total, `${issue} 18:00:00`],
      );
      await billing.refreshInvoiceStatus(conn, inv.id);
      elec = newElec; water = newWater;
    }
  }

  // Một phiếu sửa chữa đã hoàn thành và một phiếu đang chờ duyệt
  await conn.query(
    `INSERT INTO maintenance_records (room_id, equipment_id, source, description, cost, used_from_stock, status, created_by, approved_by, created_at, completed_at) VALUES
     ((SELECT id FROM rooms WHERE room_code='P101'), 1, 'PERIODIC', 'Thay bóng đèn nhà vệ sinh', 30000, 1, 'DONE', 2, NULL, '2026-10-05 08:00:00', '2026-10-05 10:00:00'),
     ((SELECT id FROM rooms WHERE room_code='P304'), 3, 'PERIODIC', 'Điều hòa hỏng block, cần thay mới', 4500000, 0, 'PENDING_APPROVAL', 2, NULL, '2026-11-20 09:00:00', NULL)`,
  );
  await conn.query(
    "UPDATE room_equipments SET `condition` = 'BROKEN' WHERE equipment_id = 3 AND room_id = (SELECT id FROM rooms WHERE room_code='P304')",
  );
}

main().catch((err) => {
  console.error('Khởi tạo thất bại:', err.message);
  process.exit(1);
});
