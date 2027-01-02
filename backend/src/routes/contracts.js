// Hợp đồng thuê phòng (Chức năng 1 - lập, duyệt, ký)
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, requireDate, toNumber, badRequest, notFound, conflict, addDays } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const billing = require('../services/billing');

const SELECT = `SELECT c.*, (SELECT COUNT(*) FROM terminations x WHERE x.contract_id = c.id) AS has_termination,
                       t.full_name AS tenant_name, t.identity_number, t.phone AS tenant_phone,
                       r.room_code, g.code AS registration_code, g.deposit_paid_at,
                       deposit_receiver.full_name AS deposit_received_by_name,
                       u.full_name AS created_by_name, a.full_name AS approved_by_name
                  FROM contracts c
                  JOIN tenants t ON t.id = c.tenant_id
                  JOIN rooms r ON r.id = c.room_id
                  LEFT JOIN registrations g ON g.id = c.registration_id
                  LEFT JOIN users deposit_receiver ON deposit_receiver.id = g.deposit_received_by
                  JOIN users u ON u.id = c.created_by
                  LEFT JOIN users a ON a.id = c.approved_by`;

router.get('/', wrap(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.status) { where = 'WHERE c.status = ?'; params.push(req.query.status); }
  res.json(await query(`${SELECT} ${where} ORDER BY c.id DESC`, params));
}));

router.get('/:id', wrap(async (req, res) => {
  const c = await queryOne(`${SELECT} WHERE c.id = ?`, [req.params.id]);
  if (!c) throw notFound('Không tìm thấy hợp đồng');
  c.services = await query(
    'SELECT s.* FROM contract_services cs JOIN services s ON s.id = cs.service_id WHERE cs.contract_id = ?',
    [c.id],
  );
  c.invoices = await query(
    `SELECT i.*, COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id = i.id),0) AS paid
       FROM invoices i WHERE i.contract_id = ? ORDER BY i.issue_date DESC`,
    [c.id],
  );
  c.termination = await queryOne('SELECT * FROM terminations WHERE contract_id = ?', [c.id]);
  c.extensions = await query(
    `SELECT x.id, x.contract_id, x.old_end_date,
            COALESCE(x.new_start_date, DATE_ADD(x.old_end_date, INTERVAL 1 DAY)) AS new_start_date,
            x.new_end_date, x.old_rent_price, x.new_rent_price, x.changed_by, x.changed_at,
            u.full_name AS changed_by_name
       FROM contract_extensions x
      JOIN users u ON u.id = x.changed_by WHERE x.contract_id = ? ORDER BY x.changed_at DESC`, [c.id]);
  res.json(c);
}));

// POST /api/contracts { registration_id, start_date?, end_date, service_ids: [] }
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['registration_id', 'end_date']);
  requireDate(b.end_date, 'Ngày kết thúc');
  const id = await transaction(async (conn) => {
    const [[g]] = await conn.query('SELECT * FROM registrations WHERE id = ? FOR UPDATE', [b.registration_id]);
    if (!g) throw notFound('Không tìm thấy phiếu đăng ký');
    if (g.status !== 'PENDING') throw conflict('Phiếu đăng ký đã được lập hợp đồng hoặc đã hủy');
    const start = b.start_date ? requireDate(b.start_date, 'Ngày bắt đầu') : g.desired_start_date;
    if (b.end_date <= start) throw badRequest('Ngày kết thúc phải sau ngày bắt đầu');
    const [[room]] = await conn.query('SELECT * FROM rooms WHERE id = ? FOR UPDATE', [g.room_id]);
    if (room.status !== 'AVAILABLE') throw conflict(`Phòng ${room.room_code} không còn trống`);

    // Giá thuê được chốt tại thời điểm lập hợp đồng
    const [r] = await conn.query(
      `INSERT INTO contracts (code, registration_id, room_id, tenant_id, start_date, end_date, rent_price,
                              deposit_amount, num_occupants, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [billing.tempCode(), g.id, g.room_id, g.tenant_id, start, b.end_date, room.price, g.deposit_amount, g.num_occupants, req.user.id],
    );
    await billing.assignCode(conn, 'contracts', r.insertId, 'HDTP');
    const serviceIds = Array.isArray(b.service_ids) ? b.service_ids : [];
    for (const sid of serviceIds) {
      const [[s]] = await conn.query("SELECT id FROM services WHERE id = ? AND type = 'FIXED' AND status = 'ACTIVE'", [sid]);
      if (!s) throw badRequest('Dịch vụ đăng ký không hợp lệ');
      await conn.query('INSERT INTO contract_services (contract_id, service_id) VALUES (?, ?)', [r.insertId, sid]);
    }
    await conn.query("UPDATE registrations SET status = 'CONTRACTED' WHERE id = ?", [g.id]);
    return r.insertId;
  });
  res.status(201).json(await queryOne(`${SELECT} WHERE c.id = ?`, [id]));
}));

// Chủ trọ duyệt, ký hợp đồng -> hợp đồng hiệu lực, phòng chuyển "Đã thuê"
router.post('/:id/approve', ownerOnly, wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'PENDING_APPROVAL') throw conflict('Hợp đồng không ở trạng thái chờ duyệt');
    await conn.query("UPDATE contracts SET status = 'ACTIVE', approved_by = ? WHERE id = ?", [req.user.id, c.id]);
    await conn.query("UPDATE rooms SET status = 'OCCUPIED' WHERE id = ?", [c.room_id]);
  });
  res.json({ message: 'Hợp đồng đã có hiệu lực' });
}));

router.post('/:id/reject', ownerOnly, wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'PENDING_APPROVAL') throw conflict('Hợp đồng không ở trạng thái chờ duyệt');
    await conn.query("UPDATE contracts SET status = 'CANCELLED', approved_by = ? WHERE id = ?", [req.user.id, c.id]);
    if (c.registration_id) await conn.query("UPDATE registrations SET status = 'CANCELLED' WHERE id = ?", [c.registration_id]);
  });
  res.json({ message: 'Đã từ chối hợp đồng' });
}));

// Gia hạn hợp đồng: PUT /api/contracts/:id/extend { start_date?, end_date, rent_price? }
router.put('/:id/extend', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['end_date']);
  const endDate = requireDate(b.end_date, 'Ngày kết thúc mới');
  const hasStartDate = b.start_date !== undefined && b.start_date !== null && String(b.start_date).trim() !== '';
  const nextPrice = b.rent_price === undefined || b.rent_price === null || b.rent_price === ''
    ? null : toNumber(b.rent_price, 'Giá thuê mới', { integer: true });
  const extension = await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'ACTIVE') throw conflict('Chỉ gia hạn được hợp đồng đang hiệu lực');
    const startDate = hasStartDate ? requireDate(b.start_date, 'Ngày bắt đầu gia hạn') : addDays(c.end_date, 1);
    if (startDate <= c.end_date) throw badRequest('Ngày bắt đầu gia hạn phải sau ngày kết thúc hiện tại');
    if (endDate <= startDate) throw badRequest('Ngày kết thúc mới phải sau ngày bắt đầu gia hạn');
    if (endDate <= c.end_date) throw badRequest('Ngày kết thúc mới phải sau ngày kết thúc hiện tại');
    const rent = nextPrice === null ? Number(c.rent_price) : nextPrice;
    const [result] = await conn.query(
      'INSERT INTO contract_extensions (contract_id, old_end_date, new_start_date, new_end_date, old_rent_price, new_rent_price, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [c.id, c.end_date, startDate, endDate, c.rent_price, rent, req.user.id]);
    await conn.query('UPDATE contracts SET end_date = ?, rent_price = ? WHERE id = ?', [endDate, rent, c.id]);
    return { id: result.insertId, start_date: startDate, end_date: endDate, rent_price: rent };
  });
  res.json({ message: 'Đã gia hạn hợp đồng và lưu lịch sử thay đổi', extension });
}));

module.exports = router;
