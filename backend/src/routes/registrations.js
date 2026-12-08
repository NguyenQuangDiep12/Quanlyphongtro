// Phiếu đăng ký thuê phòng (Chức năng 1 - bước đặt cọc)
const router = require('express').Router();
const { query, queryOne, transaction } = require('../db');
const { wrap, requireFields, toNumber, requireDate, badRequest, notFound, conflict, today } = require('../utils/http');
const billing = require('../services/billing');

const SELECT = `SELECT g.*, t.full_name AS tenant_name, t.identity_number, t.phone AS tenant_phone,
                       r.room_code, r.price AS room_price, u.full_name AS created_by_name,
                       g.deposit_paid_at, receiver.full_name AS deposit_received_by_name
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

// POST /api/registrations { tenant_id, room_id, num_occupants, deposit_amount?, desired_start_date, note }
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['tenant_id', 'room_id', 'desired_start_date']);
  requireDate(b.desired_start_date, 'Ngày dự kiến vào ở');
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
    return r.insertId;
  });
  res.status(201).json(await queryOne(`${SELECT} WHERE g.id = ?`, [id]));
}));

// Hủy phiếu (khách đổi ý) - chỉ khi chưa lập hợp đồng
router.post('/:id/cancel', wrap(async (req, res) => {
  const r = await query("UPDATE registrations SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING'", [req.params.id]);
  if (!r.affectedRows) throw conflict('Chỉ hủy được phiếu đang chờ lập hợp đồng');
  res.json({ message: 'Đã hủy phiếu đăng ký' });
}));

module.exports = router;
