// Equipment repair workflow. Damage reports and equipment changes are kept atomic.
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, oneOf, badRequest, notFound, conflict } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const config = require('../config');

const unresolved = "('PENDING_APPROVAL','APPROVED')";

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
         VALUES (?, ?, 'TENANT_REPORT', ?, 0, 0, 'PENDING_APPROVAL', ?, ?, ?, ?, NOW())`,
        [equipment.room_id, equipment.equipment_id, description, req.user.id, itemId, req.user.id, b.severity]);
      return insert.insertId;
    });
    return res.status(201).json(await queryOne('SELECT * FROM maintenance_records WHERE id = ?', [id]));
  }

  // Phiếu lập thủ công: chỉ ghi nhận sự cố, chi phí và vật tư do Chủ trọ nhập khi duyệt.
  requireFields(b, ['room_id', 'source', 'description']);
  oneOf(b.source, ['PERIODIC', 'TENANT_REPORT'], 'Nguồn');
  if (Number(b.cost || 0) !== 0 || Number(b.used_from_stock || 0) !== 0) throw badRequest('Chi phí và vật tư do Chủ trọ nhập khi duyệt phiếu');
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
       VALUES (?, ?, ?, ?, 0, 0, 'PENDING_APPROVAL', ?, ?, ?, NOW())`,
      [b.room_id, b.equipment_id || null, b.source, String(b.description).trim(), req.user.id, roomEquipmentId, req.user.id]);
    return r.insertId;
  });
  res.status(201).json(await queryOne('SELECT * FROM maintenance_records WHERE id = ?', [id]));
}));

// Phiếu "Chờ duyệt": rejection_reason rỗng = đang chờ Chủ trọ; có lý do = bị từ chối, chờ bổ sung.
const waiting = "status = 'PENDING_APPROVAL' AND rejection_reason IS NULL";

// Chủ trọ nhập dự toán và duyệt trong một bước.
router.post('/:id/approve', ownerOnly, wrap(async (req, res) => {
  requireFields(req.body, ['cost']);
  const cost = toNumber(req.body.cost, 'Chi phí');
  const used = toNumber(req.body.used_from_stock || 0, 'Số lượng lấy từ kho', { integer: true });
  await transaction(async (conn) => {
    const [[ticket]] = await conn.query(`SELECT * FROM maintenance_records WHERE id = ? AND ${waiting} FOR UPDATE`, [req.params.id]);
    if (!ticket) throw conflict('Phiếu không ở trạng thái chờ duyệt');
    if (used > 0) {
      if (!ticket.equipment_id) throw badRequest('Phiếu không gắn thiết bị để xuất kho');
      const [[stock]] = await conn.query('SELECT stock_quantity FROM equipments WHERE id = ?', [ticket.equipment_id]);
      if (stock.stock_quantity < used) throw badRequest('Kho không đủ thiết bị để thay thế');
    }
    await conn.query("UPDATE maintenance_records SET status = 'APPROVED', cost = ?, used_from_stock = ?, approved_by = ? WHERE id = ?",
      [cost, used, req.user.id, ticket.id]);
  });
  res.json({ message: 'Đã duyệt chi phí sửa chữa' });
}));

router.post('/:id/reject', ownerOnly, wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason || reason.length > 500) throw badRequest('Lý do từ chối là bắt buộc (tối đa 500 ký tự)');
  const r = await query(`UPDATE maintenance_records SET rejection_reason = ? WHERE id = ? AND ${waiting}`, [reason, req.params.id]);
  if (!r.affectedRows) throw conflict('Phiếu không ở trạng thái chờ duyệt');
  res.json({ message: 'Đã từ chối, chờ bổ sung thông tin' });
}));

const rejected = "status = 'PENDING_APPROVAL' AND rejection_reason IS NOT NULL";

// Bổ sung phiếu bị từ chối và gửi lại cho Chủ trọ.
router.post('/:id/resubmit', wrap(async (req, res) => {
  const description = String(req.body.description || '').trim();
  if (!description || description.length > 500) throw badRequest('Mô tả bắt buộc và tối đa 500 ký tự');
  const r = await query(`UPDATE maintenance_records SET description = ?, rejection_reason = NULL WHERE id = ? AND ${rejected}`,
    [description, req.params.id]);
  if (!r.affectedRows) throw conflict('Chỉ phiếu bị từ chối mới được gửi lại');
  res.json({ message: 'Đã gửi lại phiếu' });
}));

// Đóng phiếu bị từ chối khi thiết bị thực tế vẫn dùng được.
router.post('/:id/close', wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[m]] = await conn.query(`SELECT * FROM maintenance_records WHERE id = ? AND ${rejected} FOR UPDATE`, [req.params.id]);
    if (!m) throw conflict('Chỉ phiếu bị từ chối mới được đóng');
    if (m.room_equipment_id) await conn.query("UPDATE room_equipments SET `condition` = 'GOOD' WHERE id = ? AND `condition` = 'BROKEN'", [m.room_equipment_id]);
    await conn.query("UPDATE maintenance_records SET status = 'DONE', completed_at = NOW() WHERE id = ?", [m.id]);
  });
  res.json({ message: 'Đã đóng phiếu, thiết bị trở lại trạng thái Tốt' });
}));

router.post('/:id/unrepairable', ownerOnly, wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason || reason.length > 500) throw badRequest('Lý do không thể sửa là bắt buộc (tối đa 500 ký tự)');
  await transaction(async (conn) => {
    const [[ticket]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!ticket) throw notFound();
    if (!['PENDING_APPROVAL', 'APPROVED'].includes(ticket.status)) throw conflict('Phiếu không ở trạng thái có thể xác nhận không sửa được');
    const [[item]] = await conn.query("SELECT * FROM room_equipments WHERE id = ? AND `condition` = 'BROKEN' FOR UPDATE", [ticket.room_equipment_id]);
    if (!item) throw conflict('Không tìm thấy thiết bị hỏng đang gắn với phiếu');
    await conn.query("UPDATE room_equipments SET `condition` = 'UNREPAIRABLE', unrepairable_reason = ? WHERE id = ?", [reason, item.id]);
    await conn.query("UPDATE maintenance_records SET status = 'DONE', completed_at = NOW() WHERE id = ?", [ticket.id]);
  });
  res.json({ message: 'Đã xác nhận thiết bị không thể sửa chữa' });
}));

router.post('/:id/complete', wrap(async (req, res) => {
  const actualCost = req.body.actual_cost === undefined || req.body.actual_cost === '' ? null : toNumber(req.body.actual_cost, 'Chi phí thực tế');
  await transaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!m) throw notFound();
    if (m.status !== 'APPROVED') throw conflict('Phiếu chưa được duyệt hoặc đã kết thúc');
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