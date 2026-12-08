// Quản lý phòng trọ và thiết bị trong phòng
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, badRequest, notFound, conflict, oneOf } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');

// GET /api/rooms?status=AVAILABLE&q=P1
router.get('/', wrap(async (req, res) => {
  const where = [];
  const params = [];
  if (req.query.status) { where.push('r.status = ?'); params.push(req.query.status); }
  if (req.query.q) { where.push('r.room_code LIKE ?'); params.push(`%${req.query.q}%`); }
  const rows = await query(
    `SELECT r.*, c.id AS contract_id, c.code AS contract_code, c.status AS contract_status, t.full_name AS tenant_name,
            (SELECT COUNT(*) FROM room_equipments re WHERE re.room_id = r.id AND re.condition = 'BROKEN') AS broken_count
       FROM rooms r
       LEFT JOIN contracts c ON c.open_room_id = r.id
       LEFT JOIN tenants t ON t.id = c.tenant_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY r.room_code`,
    params,
  );
  res.json(rows);
}));

router.get('/:id', wrap(async (req, res) => {
  const room = await queryOne('SELECT * FROM rooms WHERE id = ?', [req.params.id]);
  if (!room) throw notFound('Không tìm thấy phòng');
  room.equipments = await query(
    `SELECT re.id, re.equipment_id, e.name, e.unit, re.quantity, re.condition, re.installed_at,
            re.unrepairable_reason, re.removed_at, re.removed_by,
            (SELECT m.id FROM maintenance_records m WHERE m.room_equipment_id = re.id
              AND m.status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') ORDER BY m.id DESC LIMIT 1) AS maintenance_ticket_id,
            (SELECT m.status FROM maintenance_records m WHERE m.room_equipment_id = re.id
              AND m.status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') ORDER BY m.id DESC LIMIT 1) AS maintenance_status
       FROM room_equipments re JOIN equipments e ON e.id = re.equipment_id
      WHERE re.room_id = ? AND re.condition IN ('GOOD','BROKEN','UNREPAIRABLE') ORDER BY e.name`,
    [room.id],
  );
  room.current_contract = await queryOne(
    `SELECT c.*, t.full_name AS tenant_name, t.phone AS tenant_phone
       FROM contracts c JOIN tenants t ON t.id = c.tenant_id WHERE c.open_room_id = ?`,
    [room.id],
  );
  room.history = await query(
    `SELECT c.code, c.start_date, c.end_date, c.status, t.full_name AS tenant_name
       FROM contracts c JOIN tenants t ON t.id = c.tenant_id WHERE c.room_id = ? ORDER BY c.start_date DESC`,
    [room.id],
  );
  room.equipment_history = await query(
    `SELECT re.id, re.equipment_id, e.name AS equipment_name, re.quantity, re.condition, re.unrepairable_reason,
            re.installed_at, re.removed_at, remover.full_name AS removed_by_name,
            d.id AS disposal_id, d.reason AS disposal_reason, d.disposal_type, d.disposal_date,
            d.disposal_value, d.status AS disposal_status
       FROM room_equipments re JOIN equipments e ON e.id = re.equipment_id
       LEFT JOIN users remover ON remover.id = re.removed_by
       LEFT JOIN equipment_disposals d ON d.room_equipment_id = re.id
      WHERE re.room_id = ? AND re.condition IN ('REMOVED','DISPOSED') ORDER BY re.removed_at DESC`, [room.id]);
  room.maintenance_history = await query(
    `SELECT m.id, m.equipment_id, e.name AS equipment_name, m.description, m.severity, m.cost,
            m.status, m.reported_at, m.completed_at, m.rejection_reason, re.unrepairable_reason
       FROM maintenance_records m LEFT JOIN equipments e ON e.id = m.equipment_id
       LEFT JOIN room_equipments re ON re.id = m.room_equipment_id
      WHERE m.room_id = ? ORDER BY m.reported_at DESC`, [room.id]);
  res.json(room);
}));

function roomFields(b) {
  requireFields(b, ['room_code', 'area', 'price']);
  return [
    String(b.room_code).trim().toUpperCase(),
    toNumber(b.floor ?? 1, 'Tầng', { integer: true }),
    toNumber(b.area, 'Diện tích', { min: 1 }),
    toNumber(b.price, 'Giá phòng'),
    toNumber(b.max_occupants ?? 4, 'Số người tối đa', { min: 1, integer: true }),
    b.description || null,
  ];
}

router.post('/', ownerOnly, wrap(async (req, res) => {
  const r = await query(
    'INSERT INTO rooms (room_code, floor, area, price, max_occupants, description) VALUES (?, ?, ?, ?, ?, ?)',
    roomFields(req.body),
  );
  res.status(201).json(await queryOne('SELECT * FROM rooms WHERE id = ?', [r.insertId]));
}));

router.put('/:id', ownerOnly, wrap(async (req, res) => {
  const r = await query(
    'UPDATE rooms SET room_code = ?, floor = ?, area = ?, price = ?, max_occupants = ?, description = ? WHERE id = ?',
    [...roomFields(req.body), req.params.id],
  );
  if (!r.affectedRows) throw notFound('Không tìm thấy phòng');
  res.json(await queryOne('SELECT * FROM rooms WHERE id = ?', [req.params.id]));
}));

// Chuyển phòng sang / ra khỏi trạng thái bảo trì (không áp dụng cho phòng đang thuê)
router.patch('/:id/status', wrap(async (req, res) => {
  const status = oneOf(req.body.status, ['AVAILABLE', 'MAINTENANCE'], 'Trạng thái');
  const room = await queryOne('SELECT * FROM rooms WHERE id = ?', [req.params.id]);
  if (!room) throw notFound('Không tìm thấy phòng');
  const open = await queryOne('SELECT id FROM contracts WHERE open_room_id = ?', [room.id]);
  if (open || room.status === 'OCCUPIED') throw conflict('Phòng đang có hợp đồng, không thể đổi trạng thái');
  await query('UPDATE rooms SET status = ? WHERE id = ?', [status, room.id]);
  res.json({ message: 'Đã cập nhật trạng thái phòng' });
}));

router.delete('/:id', ownerOnly, wrap(async (req, res) => {
  const used = await queryOne(
    'SELECT (SELECT COUNT(*) FROM contracts WHERE room_id = ?) + (SELECT COUNT(*) FROM registrations WHERE room_id = ?) AS n',
    [req.params.id, req.params.id],
  );
  if (used.n > 0) throw conflict('Phòng đã có lịch sử thuê, không thể xóa');
  await transaction(async (conn) => {
    // Trả thiết bị về kho trước khi xóa phòng
    await conn.query(
      `UPDATE equipments e JOIN room_equipments re ON re.equipment_id = e.id
          SET e.stock_quantity = e.stock_quantity + re.quantity WHERE re.room_id = ? AND re.condition = 'GOOD'`,
      [req.params.id],
    );
    const [r] = await conn.query('DELETE FROM rooms WHERE id = ?', [req.params.id]);
    if (!r.affectedRows) throw notFound('Không tìm thấy phòng');
  });
  res.json({ message: 'Đã xóa phòng' });
}));

// ---- Thiết bị trong phòng ----

// POST /api/rooms/:id/equipments { equipment_id, quantity } - lấy thiết bị từ kho lắp vào phòng
router.post('/:id/equipments', wrap(async (req, res) => {
  requireFields(req.body, ['equipment_id', 'quantity']);
  const qty = toNumber(req.body.quantity, 'Số lượng', { min: 1, integer: true });
  await transaction(async (conn) => {
    const [[eq]] = await conn.query('SELECT * FROM equipments WHERE id = ? FOR UPDATE', [req.body.equipment_id]);
    if (!eq) throw notFound('Không tìm thấy thiết bị');
    if (eq.stock_quantity < qty) throw badRequest(`Kho chỉ còn ${eq.stock_quantity} ${eq.unit} ${eq.name}`);
    await conn.query('UPDATE equipments SET stock_quantity = stock_quantity - ? WHERE id = ?', [qty, eq.id]);
    const units = Array.from({ length: qty }, () => [req.params.id, eq.id, 1, 'GOOD']);
    await conn.query('INSERT INTO room_equipments (room_id, equipment_id, quantity, `condition`) VALUES ?', [units]);
  });
  res.status(201).json({ message: 'Đã lắp thiết bị vào phòng' });
}));

// PATCH /api/rooms/:id/equipments/:reId { condition }
router.patch('/:id/equipments/:reId', wrap(async (req, res) => {
  const cond = oneOf(req.body.condition, ['GOOD', 'BROKEN'], 'Tình trạng');
  await transaction(async (conn) => {
    const [[equipment]] = await conn.query('SELECT * FROM room_equipments WHERE id = ? AND room_id = ? FOR UPDATE', [req.params.reId, req.params.id]);
    if (!equipment) throw notFound();
    if (!['GOOD', 'BROKEN'].includes(equipment.condition)) throw conflict('Tình trạng thiết bị chỉ được thay đổi trong kho hoặc khi chưa tháo');
    if (cond === 'GOOD') {
      const [[ticket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [equipment.id]);
      if (ticket) throw conflict('Thiết bị có phiếu sửa chữa chưa hoàn tất');
    }
    await conn.query('UPDATE room_equipments SET `condition` = ? WHERE id = ?', [cond, equipment.id]);
  });
  res.json({ message: 'Đã cập nhật tình trạng thiết bị' });
}));

router.post('/:id/equipments/:reId/unrepairable', ownerOnly, wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason || reason.length > 500) throw badRequest('Lý do không thể sửa là bắt buộc (tối đa 500 ký tự)');
  await transaction(async (conn) => {
    const [[item]] = await conn.query("SELECT * FROM room_equipments WHERE id = ? AND room_id = ? AND `condition` = 'BROKEN' FOR UPDATE", [req.params.reId, req.params.id]);
    if (!item) throw conflict('Chỉ thiết bị đang hỏng mới được xác nhận không thể sửa');
    const [tickets] = await conn.query(
      "SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') FOR UPDATE", [item.id]);
    await conn.query("UPDATE room_equipments SET `condition` = 'UNREPAIRABLE', unrepairable_reason = ? WHERE id = ?", [reason, item.id]);
    if (tickets.length) await conn.query("UPDATE maintenance_records SET status = 'UNREPAIRABLE' WHERE id IN (?)", [tickets.map((ticket) => ticket.id)]);
  });
  res.json({ message: 'Đã xác nhận thiết bị không thể sửa chữa' });
}));

// DELETE /api/rooms/:id/equipments/:reId - tháo thiết bị, còn tốt thì trả về kho
router.delete('/:id/equipments/:reId', wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[re]] = await conn.query('SELECT * FROM room_equipments WHERE id = ? AND room_id = ? FOR UPDATE', [req.params.reId, req.params.id]);
    if (!re) throw notFound();
    const [[ticket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [re.id]);
    if (ticket) throw conflict('Không thể tháo thiết bị đang có phiếu sửa chữa chưa hoàn tất');
    if (re.condition === 'GOOD') await conn.query('UPDATE equipments SET stock_quantity = stock_quantity + ? WHERE id = ?', [re.quantity, re.equipment_id]);
    else if (re.condition !== 'UNREPAIRABLE') throw conflict('Chỉ tháo thiết bị còn tốt hoặc đã xác nhận không thể sửa');
    await conn.query("UPDATE room_equipments SET `condition` = 'REMOVED', removed_at = NOW(), removed_by = ? WHERE id = ?", [req.user.id, re.id]);
  });
  res.json({ message: 'Đã tháo thiết bị khỏi phòng' });
}));

module.exports = router;
