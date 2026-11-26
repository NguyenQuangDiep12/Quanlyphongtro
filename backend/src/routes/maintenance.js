// Sửa chữa thiết bị (Chức năng 2)
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, oneOf, badRequest, notFound, conflict } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const config = require('../config');

router.get('/', wrap(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.status) { where = 'WHERE m.status = ?'; params.push(req.query.status); }
  res.json(await query(
    `SELECT m.*, r.room_code, e.name AS equipment_name, u.full_name AS created_by_name, a.full_name AS approved_by_name
       FROM maintenance_records m
       JOIN rooms r ON r.id = m.room_id
       LEFT JOIN equipments e ON e.id = m.equipment_id
       JOIN users u ON u.id = m.created_by
       LEFT JOIN users a ON a.id = m.approved_by
      ${where} ORDER BY m.created_at DESC`,
    params,
  ));
}));

router.get('/config', (req, res) => res.json({ approval_limit: config.maintenanceApprovalLimit }));

// POST /api/maintenance { room_id, equipment_id?, source, description, cost, used_from_stock }
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['room_id', 'source', 'description']);
  oneOf(b.source, ['PERIODIC', 'TENANT_REPORT'], 'Nguồn');
  const cost = toNumber(b.cost ?? 0, 'Chi phí');
  const used = toNumber(b.used_from_stock ?? 0, 'Số lượng lấy từ kho', { integer: true });
  if (used > 0 && !b.equipment_id) throw badRequest('Phải chọn thiết bị khi lấy vật tư từ kho');
  // Chi phí vượt hạn mức -> chờ Chủ trọ duyệt; ngược lại được duyệt ngay
  const status = cost > config.maintenanceApprovalLimit ? 'PENDING_APPROVAL' : 'APPROVED';
  const id = await transaction(async (conn) => {
    const [r] = await conn.query(
      `INSERT INTO maintenance_records (room_id, equipment_id, source, description, cost, used_from_stock, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.room_id, b.equipment_id || null, b.source, b.description, cost, used, status, req.user.id],
    );
    if (b.equipment_id) {
      await conn.query("UPDATE room_equipments SET `condition` = 'BROKEN' WHERE room_id = ? AND equipment_id = ?", [b.room_id, b.equipment_id]);
    }
    return r.insertId;
  });
  res.status(201).json(await queryOne('SELECT * FROM maintenance_records WHERE id = ?', [id]));
}));

async function decide(req, res, status) {
  const r = await query(
    "UPDATE maintenance_records SET status = ?, approved_by = ? WHERE id = ? AND status = 'PENDING_APPROVAL'",
    [status, req.user.id, req.params.id],
  );
  if (!r.affectedRows) throw conflict('Phiếu không ở trạng thái chờ duyệt');
  res.json({ message: status === 'APPROVED' ? 'Đã duyệt chi phí sửa chữa' : 'Đã từ chối phiếu sửa chữa' });
}
router.post('/:id/approve', ownerOnly, wrap((req, res) => decide(req, res, 'APPROVED')));
router.post('/:id/reject', ownerOnly, wrap((req, res) => decide(req, res, 'REJECTED')));

// Hoàn thành sửa chữa: trừ vật tư trong kho, đánh dấu thiết bị trong phòng là tốt
router.post('/:id/complete', wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM maintenance_records WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!m) throw notFound();
    if (m.status !== 'APPROVED') throw conflict('Chỉ hoàn thành được phiếu đã được duyệt');
    if (m.used_from_stock > 0) {
      const [r] = await conn.query(
        'UPDATE equipments SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?',
        [m.used_from_stock, m.equipment_id, m.used_from_stock],
      );
      if (!r.affectedRows) throw badRequest('Kho không đủ thiết bị để thay thế');
    }
    if (m.equipment_id) {
      await conn.query("UPDATE room_equipments SET `condition` = 'GOOD' WHERE room_id = ? AND equipment_id = ?", [m.room_id, m.equipment_id]);
    }
    await conn.query("UPDATE maintenance_records SET status = 'DONE', completed_at = NOW() WHERE id = ?", [m.id]);
  });
  res.json({ message: 'Đã hoàn thành sửa chữa, cập nhật kho thiết bị' });
}));

module.exports = router;
