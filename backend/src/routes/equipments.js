// Kho thiết bị
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, badRequest, notFound, conflict, oneOf, requireDate } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');

router.get('/', wrap(async (req, res) => {
  res.json(await query(
    `SELECT e.*,
            COALESCE(SUM(CASE WHEN re.condition IN ('GOOD','BROKEN','UNREPAIRABLE') THEN re.quantity ELSE 0 END), 0) AS in_rooms,
            COALESCE(SUM(CASE WHEN re.condition = 'BROKEN' THEN re.quantity ELSE 0 END), 0) AS broken,
            COALESCE(SUM(CASE WHEN re.condition = 'UNREPAIRABLE' THEN re.quantity ELSE 0 END), 0) AS unrepairable,
            COALESCE(SUM(CASE WHEN re.condition = 'REMOVED' THEN re.quantity ELSE 0 END), 0) AS removed,
            COALESCE(SUM(CASE WHEN re.condition = 'DISPOSED' THEN re.quantity ELSE 0 END), 0) AS disposed,
            (SELECT COALESCE(SUM(rp.quantity), 0) FROM room_equipments rp
              JOIN maintenance_records m ON m.room_equipment_id = rp.id AND m.status = 'IN_PROGRESS'
             WHERE rp.equipment_id = e.id) AS repairing
       FROM equipments e LEFT JOIN room_equipments re ON re.equipment_id = e.id
      GROUP BY e.id ORDER BY e.name`,
  ));
}));

router.get('/disposals', wrap(async (req, res) => {
  res.json(await query(
    `SELECT d.*, re.quantity, re.room_id, r.room_code, e.id AS equipment_id, e.name AS equipment_name,
            creator.full_name AS created_by_name, approver.full_name AS approved_by_name
       FROM equipment_disposals d JOIN room_equipments re ON re.id = d.room_equipment_id
       JOIN rooms r ON r.id = re.room_id JOIN equipments e ON e.id = re.equipment_id
       JOIN users creator ON creator.id = d.created_by LEFT JOIN users approver ON approver.id = d.approved_by
      ORDER BY d.created_at DESC`,
  ));
}));

router.get('/removed', wrap(async (req, res) => {
  res.json(await query(
    `SELECT re.id AS room_equipment_id, re.quantity, re.room_id, re.unrepairable_reason,
            r.room_code, e.id AS equipment_id, e.name AS equipment_name
       FROM room_equipments re JOIN rooms r ON r.id = re.room_id JOIN equipments e ON e.id = re.equipment_id
       LEFT JOIN equipment_disposals d ON d.room_equipment_id = re.id
      WHERE re.condition = 'REMOVED' AND re.unrepairable_reason IS NOT NULL AND d.id IS NULL
      ORDER BY re.removed_at DESC`,
  ));
}));

router.post('/disposals', ownerOnly, wrap(async (req, res) => {
  requireFields(req.body, ['room_equipment_id', 'reason', 'disposal_type', 'disposal_date']);
  const reason = String(req.body.reason).trim();
  if (!reason || reason.length > 500) throw badRequest('Lý do thanh lý bắt buộc (tối đa 500 ký tự)');
  const type = oneOf(req.body.disposal_type, ['SOLD', 'SCRAPPED', 'DISCARDED'], 'Hình thức thanh lý');
  const disposalDate = requireDate(req.body.disposal_date, 'Ngày thanh lý');
  const value = req.body.disposal_value === undefined || req.body.disposal_value === '' ? null : toNumber(req.body.disposal_value, 'Giá trị thu hồi');
  const id = await transaction(async (conn) => {
    const [[item]] = await conn.query("SELECT * FROM room_equipments WHERE id = ? AND `condition` = 'REMOVED' FOR UPDATE", [req.body.room_equipment_id]);
    if (!item || !item.unrepairable_reason || item.quantity !== 1) throw conflict('Chỉ thiết bị đơn lẻ đã xác nhận không thể sửa mới được lập phiếu thanh lý');
    const [[openTicket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [item.id]);
    if (openTicket) throw conflict('Thiết bị còn phiếu sửa chữa đang xử lý');
    const [created] = await conn.query(
      `INSERT INTO equipment_disposals (room_equipment_id, reason, disposal_type, disposal_date, disposal_value, status, created_by, note)
       VALUES (?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?)`,
      [item.id, reason, type, disposalDate, value, req.user.id, req.body.note || null]);
    return created.insertId;
  });
  res.status(201).json(await queryOne('SELECT * FROM equipment_disposals WHERE id = ?', [id]));
}));

router.post('/disposals/:id/approve', ownerOnly, wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[disposal]] = await conn.query('SELECT * FROM equipment_disposals WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!disposal) throw notFound();
    if (disposal.status !== 'PENDING_APPROVAL') throw conflict('Phiếu thanh lý đã được xử lý');
    const [[item]] = await conn.query("SELECT * FROM room_equipments WHERE id = ? AND `condition` = 'REMOVED' FOR UPDATE", [disposal.room_equipment_id]);
    if (!item || !item.unrepairable_reason || item.quantity !== 1) throw conflict('Thiết bị không còn ở trạng thái đủ điều kiện thanh lý');
    const [[openTicket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [item.id]);
    if (openTicket) throw conflict('Thiết bị còn phiếu sửa chữa đang xử lý');
    await conn.query("UPDATE equipment_disposals SET status = 'APPROVED', approved_by = ? WHERE id = ?", [req.user.id, disposal.id]);
    await conn.query("UPDATE room_equipments SET `condition` = 'DISPOSED' WHERE id = ?", [item.id]);
  });
  res.json({ message: 'Đã duyệt thanh lý thiết bị' });
}));

router.post('/', wrap(async (req, res) => {
  requireFields(req.body, ['name']);
  const r = await query(
    'INSERT INTO equipments (name, unit, stock_quantity) VALUES (?, ?, ?)',
    [req.body.name.trim(), req.body.unit || 'cái', toNumber(req.body.stock_quantity ?? 0, 'Số lượng', { integer: true })],
  );
  res.status(201).json(await queryOne('SELECT * FROM equipments WHERE id = ?', [r.insertId]));
}));

router.put('/:id', wrap(async (req, res) => {
  requireFields(req.body, ['name']);
  const r = await query('UPDATE equipments SET name = ?, unit = ? WHERE id = ?', [req.body.name.trim(), req.body.unit || 'cái', req.params.id]);
  if (!r.affectedRows) throw notFound();
  res.json(await queryOne('SELECT * FROM equipments WHERE id = ?', [req.params.id]));
}));

// PATCH /api/equipments/:id/stock { delta } - nhập (+) hoặc xuất hủy (-) kho
router.patch('/:id/stock', wrap(async (req, res) => {
  const delta = toNumber(req.body.delta, 'Số lượng', { min: null, integer: true });
  if (delta === 0) throw badRequest('Số lượng thay đổi phải khác 0');
  const r = await query(
    'UPDATE equipments SET stock_quantity = stock_quantity + ? WHERE id = ? AND stock_quantity + ? >= 0',
    [delta, req.params.id, delta],
  );
  if (!r.affectedRows) throw badRequest('Không tìm thấy thiết bị hoặc số lượng tồn kho không đủ');
  res.json(await queryOne('SELECT * FROM equipments WHERE id = ?', [req.params.id]));
}));

module.exports = router;
