// Phiếu đăng ký thuê phòng (Chức năng 1 - bước đặt cọc)
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, requireDate, badRequest, notFound, conflict, today } = require('../utils/http');
const billing = require('../services/billing');

const SELECT = `SELECT g.*, t.full_name AS tenant_name, t.identity_number, t.phone AS tenant_phone,
                       r.room_code, r.price AS room_price, u.full_name AS created_by_name,
                       g.deposit_paid_at, receiver.full_name AS deposit_received_by_name,
                       (SELECT c.status FROM contracts c WHERE c.registration_id = g.id) AS contract_status,
                       (SELECT GROUP_CONCAT(s.name ORDER BY s.id SEPARATOR ', ')
                          FROM contracts c JOIN contract_services cs ON cs.contract_id = c.id
                          JOIN services s ON s.id = cs.service_id
                         WHERE c.registration_id = g.id) AS service_names
                  FROM registrations g
                  JOIN tenants t ON t.id = g.tenant_id
                  JOIN rooms r ON r.id = g.room_id
                  JOIN users u ON u.id = g.created_by
                  LEFT JOIN users receiver ON receiver.id = g.deposit_received_by`;

router.get('/', wrap(async (req, res) => {
  const params = [];
  let where = '';
  if (req.query.status) { where = 'WHERE g.status = ?'; params.push(req.query.status); }
  res.json(await query(`${SELECT} ${where} ORDER BY g.id DESC`, params));
}));

router.get('/:id', wrap(async (req, res) => {
  const g = await queryOne(`${SELECT} WHERE g.id = ?`, [req.params.id]);
  if (!g) throw notFound('Không tìm thấy phiếu đăng ký');
  res.json(g);
}));

// POST /api/registrations { tenant_id, room_id, num_occupants, deposit_amount?, desired_start_date, end_date, service_ids?, note }
// Lập phiếu đăng ký + đặt cọc và lập luôn hợp đồng (chờ Chủ trọ duyệt) trong cùng một bước.
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['tenant_id', 'room_id', 'desired_start_date', 'end_date']);
  requireDate(b.desired_start_date, 'Ngày dự kiến vào ở');
  requireDate(b.end_date, 'Ngày kết thúc');
  if (b.end_date <= b.desired_start_date) throw badRequest('Ngày kết thúc phải sau ngày bắt đầu');
  const serviceIds = [...new Set(Array.isArray(b.service_ids) ? b.service_ids.map(Number) : [])];
  const depositDate = b.deposit_paid_at ? requireDate(b.deposit_paid_at, 'Ngày nhận cọc') : today();
  const people = toNumber(b.num_occupants ?? 1, 'Số người ở', { min: 1, integer: true });

  const id = await transaction(async (conn) => {
    const [[room]] = await conn.query('SELECT * FROM rooms WHERE id = ? FOR UPDATE', [b.room_id]);
    if (!room) throw notFound('Không tìm thấy phòng');
    if (room.status !== 'AVAILABLE') throw conflict(`Phòng ${room.room_code} hiện không còn trống`);
    if (people > room.max_occupants) throw badRequest(`Phòng ${room.room_code} chỉ ở tối đa ${room.max_occupants} người`);
    const [[busy]] = await conn.query(
      `SELECT (SELECT COUNT(*) FROM registrations WHERE room_id = ? AND status = 'PENDING')
            + (SELECT COUNT(*) FROM contracts WHERE open_room_id = ?) AS n`,
      [room.id, room.id],
    );
    if (busy.n > 0) throw conflict(`Phòng ${room.room_code} đã có khách đặt cọc`);
    const [[tenant]] = await conn.query('SELECT id FROM tenants WHERE id = ?', [b.tenant_id]);
    if (!tenant) throw notFound('Không tìm thấy khách thuê');

    // Mặc định tiền cọc bằng 1 tháng tiền phòng
    const deposit = b.deposit_amount === undefined || b.deposit_amount === '' ? room.price : toNumber(b.deposit_amount, 'Tiền cọc');
    const [r] = await conn.query(
      `INSERT INTO registrations (code, tenant_id, room_id, num_occupants, deposit_amount, deposit_paid_at, deposit_received_by, desired_start_date, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [billing.tempCode(), tenant.id, room.id, people, deposit, `${depositDate} 00:00:00`, req.user.id, b.desired_start_date, b.note || null, req.user.id],
    );
    await billing.assignCode(conn, 'registrations', r.insertId, 'PDK');

    // Lập hợp đồng ngay (Chờ duyệt); giá thuê chốt tại thời điểm lập
    const [c] = await conn.query(
      `INSERT INTO contracts (code, registration_id, room_id, tenant_id, start_date, end_date, rent_price,
                              deposit_amount, num_occupants, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [billing.tempCode(), r.insertId, room.id, tenant.id, b.desired_start_date, b.end_date, room.price, deposit, people, req.user.id],
    );
    await billing.assignCode(conn, 'contracts', c.insertId, 'HDTP');
    for (const sid of serviceIds) {
      const [[s]] = await conn.query("SELECT id FROM services WHERE id = ? AND type = 'FIXED' AND status = 'ACTIVE'", [sid]);
      if (!s) throw badRequest('Dịch vụ đăng ký không hợp lệ');
      await conn.query('INSERT INTO contract_services (contract_id, service_id) VALUES (?, ?)', [c.insertId, sid]);
    }
    await conn.query("UPDATE registrations SET status = 'CONTRACTED' WHERE id = ?", [r.insertId]);
    return r.insertId;
  });
  res.status(201).json(await queryOne(`${SELECT} WHERE g.id = ?`, [id]));
}));

// Hủy phiếu (khách đổi ý) - khi hợp đồng còn chờ Chủ trọ duyệt (hoặc phiếu cũ chưa lập hợp đồng)
router.post('/:id/cancel', wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[g]] = await conn.query('SELECT * FROM registrations WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!g) throw notFound('Không tìm thấy phiếu đăng ký');
    const [[c]] = await conn.query('SELECT id, status FROM contracts WHERE registration_id = ? FOR UPDATE', [g.id]);
    const cancellable = g.status === 'PENDING' || (g.status === 'CONTRACTED' && c && c.status === 'PENDING_APPROVAL');
    if (!cancellable) throw conflict('Chỉ hủy được phiếu có hợp đồng đang chờ duyệt');
    if (c) await conn.query("UPDATE contracts SET status = 'CANCELLED' WHERE id = ?", [c.id]);
    await conn.query("UPDATE registrations SET status = 'CANCELLED' WHERE id = ?", [g.id]);
  });
  res.json({ message: 'Đã hủy phiếu đăng ký' });
}));

module.exports = router;