// Equipment repair workflow. Damage reports and equipment changes are kept atomic.
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, oneOf, badRequest, notFound, conflict } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const config = require('../config');

const unresolved = "('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS')";

router.get('/', wrap(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.status) { where = 'WHERE m.status = ?'; params.push(req.query.status); }
  res.json(await query(
    `SELECT m.*, r.room_code, e.name AS equipment_name,
            reporter.full_name AS reporter_name, creator.full_name AS created_by_name,
            a.full_name AS approved_by_name
       FROM maintenance_records m JOIN rooms r ON r.id = m.room_id
       LEFT JOIN equipments e ON e.id = m.equipment_id
       JOIN users creator ON creator.id = m.created_by
       LEFT JOIN users reporter ON reporter.id = m.reporter_id
       LEFT JOIN users a ON a.id = m.approved_by
      ${where} ORDER BY m.reported_at DESC, m.created_at DESC`, params));
}));

router.get('/config', (req, res) => res.json({ approval_limit: config.maintenanceApprovalLimit }));

router.post('/:id/estimate', ownerOnly, wrap(async (req, res) => {
  const cost = toNumber(req.body.cost, 'Chi phí');
  const used = toNumber(req.body.used_from_stock ?? 0, 'Số lượng lấy từ kho', { integer: true });
  await transaction(async (conn) => {
    const [[ticket]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!ticket) throw notFound();
    if (ticket.status !== 'REPORTED') throw conflict('Chỉ báo hỏng mới nhận dự toán');
    if (used && !ticket.equipment_id) throw badRequest('Phiếu không gắn thiết bị để xuất kho');
    const nextStatus = cost > config.maintenanceApprovalLimit ? 'PENDING_APPROVAL' : 'APPROVED';
    await conn.query('UPDATE maintenance_records SET cost = ?, used_from_stock = ?, status = ? WHERE id = ?', [cost, used, nextStatus, ticket.id]);
  });
  res.json({ message: 'Đã ghi dự toán sửa chữa' });
}));

// Room detail damage report: equipment_record_id refers to room_equipments.id.
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  if (b.equipment_record_id !== undefined || b.severity !== undefined) {
    requireFields(b, ['room_id', 'equipment_record_id', 'description', 'severity']);
    oneOf(b.severity, ['LOW', 'MEDIUM', 'HIGH'], 'Mức độ');
    if (b.cost !== undefined || b.used_from_stock !== undefined) throw badRequest('Báo hỏng không nhận chi phí hoặc vật tư dự kiến');
    const description = String(b.description).trim();
    if (!description || description.length > 500) throw badRequest('Mô tả bắt buộc và tối đa 500 ký tự');
    const id = await transaction(async (conn) => {
      const [[equipment]] = await conn.query(
        `SELECT re.id, re.room_id, re.equipment_id, re.condition, re.quantity
           FROM room_equipments re WHERE re.id = ? AND re.room_id = ? FOR UPDATE`,
        [b.equipment_record_id, b.room_id]);
      if (!equipment) throw badRequest('Thiết bị không thuộc phòng đã chọn');
      if (equipment.condition !== 'GOOD') throw conflict('Thiết bị không còn ở trạng thái có thể báo hỏng');
      const [[existing]] = await conn.query(
        `SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ${unresolved} LIMIT 1 FOR UPDATE`,
        [equipment.id]);
      if (existing) throw conflict('Thiết bị đã có phiếu sửa chữa chưa hoàn tất');
      let itemId = equipment.id;
      if (equipment.quantity > 1) {
        await conn.query('UPDATE room_equipments SET quantity = quantity - 1 WHERE id = ?', [equipment.id]);
        const [item] = await conn.query("INSERT INTO room_equipments (room_id, equipment_id, quantity, `condition`) VALUES (?, ?, 1, 'BROKEN')", [equipment.room_id, equipment.equipment_id]);
        itemId = item.insertId;
      } else await conn.query("UPDATE room_equipments SET `condition` = 'BROKEN' WHERE id = ?", [equipment.id]);
      const [insert] = await conn.query(
        `INSERT INTO maintenance_records (room_id, equipment_id, source, description, cost, used_from_stock, status, created_by, room_equipment_id, reporter_id, severity, reported_at)
         VALUES (?, ?, 'TENANT_REPORT', ?, 0, 0, 'REPORTED', ?, ?, ?, ?, NOW())`,
        [equipment.room_id, equipment.equipment_id, description, req.user.id, itemId, req.user.id, b.severity]);
      return insert.insertId;
    });
    return res.status(201).json(await queryOne('SELECT * FROM maintenance_records WHERE id = ?', [id]));
  }

  // Keep the established manual maintenance entry flow and approval threshold.
  requireFields(b, ['room_id', 'source', 'description']);
  oneOf(b.source, ['PERIODIC', 'TENANT_REPORT'], 'Nguồn');
  const cost = toNumber(b.cost ?? 0, 'Chi phí');
  const used = toNumber(b.used_from_stock ?? 0, 'Số lượng lấy từ kho', { integer: true });
  if (used > 0 && !b.equipment_id) throw badRequest('Phải chọn thiết bị khi lấy vật tư từ kho');
  const status = cost > config.maintenanceApprovalLimit ? 'PENDING_APPROVAL' : 'APPROVED';
  const id = await transaction(async (conn) => {
    let roomEquipmentId = null;
    if (b.equipment_id) {
      const [[equipment]] = await conn.query("SELECT * FROM room_equipments WHERE room_id = ? AND equipment_id = ? AND `condition` IN ('GOOD','BROKEN') ORDER BY id LIMIT 1 FOR UPDATE", [b.room_id, b.equipment_id]);
      if (!equipment) throw badRequest('Thiết bị không thuộc phòng đã chọn');
      const [[existing]] = await conn.query(`SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ${unresolved} LIMIT 1`, [equipment.id]);
      if (existing) throw conflict('Thiết bị đã có phiếu sửa chữa chưa hoàn tất');
      if (equipment.quantity > 1) {
        await conn.query('UPDATE room_equipments SET quantity = quantity - 1 WHERE id = ?', [equipment.id]);
        const [item] = await conn.query("INSERT INTO room_equipments (room_id, equipment_id, quantity, `condition`) VALUES (?, ?, 1, 'BROKEN')", [equipment.room_id, equipment.equipment_id]);
        roomEquipmentId = item.insertId;
      } else if (equipment.condition === 'GOOD') {
        await conn.query("UPDATE room_equipments SET `condition` = 'BROKEN' WHERE id = ?", [equipment.id]);
        roomEquipmentId = equipment.id;
      } else roomEquipmentId = equipment.id;
    }
    const [r] = await conn.query(
      `INSERT INTO maintenance_records (room_id, equipment_id, source, description, cost, used_from_stock, status, created_by, room_equipment_id, reporter_id, reported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [b.room_id, b.equipment_id || null, b.source, String(b.description).trim(), cost, used, status, req.user.id, roomEquipmentId, req.user.id]);
    return r.insertId;
  });
  res.status(201).json(await queryOne('SELECT * FROM maintenance_records WHERE id = ?', [id]));
}));

async function decide(req, res, status) {
  const reason = status === 'REJECTED' ? String(req.body.reason || '').trim() : null;
  if (status === 'REJECTED' && !reason) throw badRequest('Vui lòng ghi lý do từ chối');
  const eligible = status === 'REJECTED' ? "status IN ('REPORTED','PENDING_APPROVAL')" : "status = 'PENDING_APPROVAL'";
  const r = await query(
    `UPDATE maintenance_records SET status = ?, approved_by = ?, rejection_reason = ?
      WHERE id = ? AND ${eligible}`,
    [status, req.user.id, reason, req.params.id]);
  if (!r.affectedRows) throw conflict('Phiếu không ở trạng thái chờ xử lý');
  res.json({ message: status === 'APPROVED' ? 'Đã duyệt chi phí sửa chữa' : 'Đã từ chối phiếu sửa chữa' });
}
router.post('/:id/approve', ownerOnly, wrap((req, res) => decide(req, res, 'APPROVED')));
router.post('/:id/reject', ownerOnly, wrap((req, res) => decide(req, res, 'REJECTED')));

router.post('/:id/start', wrap(async (req, res) => {
  const r = await query("UPDATE maintenance_records SET status = 'IN_PROGRESS' WHERE id = ? AND status = 'APPROVED'", [req.params.id]);
  if (!r.affectedRows) throw conflict('Chỉ phiếu đã duyệt mới được bắt đầu sửa');
  res.json({ message: 'Đã bắt đầu sửa chữa' });
}));

router.post('/:id/unrepairable', ownerOnly, wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason || reason.length > 500) throw badRequest('Lý do không thể sửa là bắt buộc (tối đa 500 ký tự)');
  await transaction(async (conn) => {
    const [[ticket]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!ticket) throw notFound();
    if (!['REPORTED', 'PENDING_APPROVAL', 'APPROVED', 'IN_PROGRESS'].includes(ticket.status)) throw conflict('Phiếu không ở trạng thái có thể xác nhận không sửa được');
    const [[item]] = await conn.query("SELECT * FROM room_equipments WHERE id = ? AND `condition` = 'BROKEN' FOR UPDATE", [ticket.room_equipment_id]);
    if (!item) throw conflict('Không tìm thấy thiết bị hỏng đang gắn với phiếu');
    await conn.query("UPDATE room_equipments SET `condition` = 'UNREPAIRABLE', unrepairable_reason = ? WHERE id = ?", [reason, item.id]);
    await conn.query("UPDATE maintenance_records SET status = 'UNREPAIRABLE' WHERE id = ?", [ticket.id]);
  });
  res.json({ message: 'Đã xác nhận thiết bị không thể sửa chữa' });
}));

router.post('/:id/complete', wrap(async (req, res) => {
  const actualCost = req.body.actual_cost === undefined || req.body.actual_cost === '' ? null : toNumber(req.body.actual_cost, 'Chi phí thực tế');
  await transaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!m) throw notFound();
    if (!['APPROVED', 'IN_PROGRESS'].includes(m.status)) throw conflict('Phiếu chưa được duyệt hoặc đã kết thúc');
    if (m.used_from_stock > 0) {
      const [r] = await conn.query('UPDATE equipments SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?', [m.used_from_stock, m.equipment_id, m.used_from_stock]);
      if (!r.affectedRows) throw badRequest('Kho không đủ thiết bị để thay thế');
    }
    if (m.room_equipment_id) await conn.query("UPDATE room_equipments SET `condition` = 'GOOD' WHERE id = ?", [m.room_equipment_id]);
    await conn.query("UPDATE maintenance_records SET status = 'DONE', completed_at = NOW(), actual_cost = ? WHERE id = ?", [actualCost, m.id]);
  });
  res.json({ message: 'Đã hoàn thành sửa chữa, cập nhật kho thiết bị' });
}));

module.exports = router;
