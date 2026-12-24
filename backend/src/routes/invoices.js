// Hóa đơn và thanh toán định kỳ (Chức năng 5)
const router = require('express').Router();
const { query, queryOne, transaction, pool } = require('../db');
const { wrap, requireFields, toNumber, oneOf, badRequest, notFound, conflict, today, addDays, isDate, AppError } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const billing = require('../services/billing');

const SELECT = `SELECT i.*, c.code AS contract_code, r.room_code, t.full_name AS tenant_name, t.phone AS tenant_phone,
                       (SELECT x.status FROM terminations x WHERE x.settlement_invoice_id = i.id) AS termination_status,
                       COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id), 0) AS paid
                  FROM invoices i
                  JOIN contracts c ON c.id = i.contract_id
                  JOIN rooms r ON r.id = c.room_id
                  JOIN tenants t ON t.id = c.tenant_id`;

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// GET /api/invoices?status=&period=&type=&contract_id=&q=
router.get('/', wrap(async (req, res) => {
  const where = [];
  const params = [];
  for (const key of ['status', 'period', 'type', 'contract_id']) {
    if (req.query[key]) { where.push(`i.${key} = ?`); params.push(req.query[key]); }
  }
  if (req.query.q) { where.push('(r.room_code LIKE ? OR t.full_name LIKE ? OR i.code LIKE ?)'); params.push(...Array(3).fill(`%${req.query.q}%`)); }
  res.json(await query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.issue_date DESC, i.id DESC`, params));
}));

// GET /api/invoices/prepare?contract_id=&period= - gợi ý chỉ số cũ và các khoản phí trước khi lập hóa đơn
router.get('/prepare', wrap(async (req, res) => {
  const { contract_id: contractId, period } = req.query;
  if (!contractId || !PERIOD_RE.test(period || '')) throw badRequest('Cần chọn hợp đồng và kỳ (YYYY-MM)');
  const c = await queryOne(
    `SELECT c.*, r.room_code, t.full_name AS tenant_name FROM contracts c
       JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id WHERE c.id = ?`,
    [contractId],
  );
  if (!c) throw notFound('Không tìm thấy hợp đồng');
  const conn = await pool.getConnection();
  try {
    const [metered] = await conn.query("SELECT * FROM services WHERE type = 'METERED' AND status = 'ACTIVE' ORDER BY id");
    for (const s of metered) s.old_index = await billing.lastMeterIndex(conn, c.room_id, s.id);
    const [fixed] = await conn.query(
      "SELECT s.* FROM contract_services cs JOIN services s ON s.id = cs.service_id WHERE cs.contract_id = ? AND s.status = 'ACTIVE'",
      [c.id],
    );
    const [[exists]] = await conn.query(
      "SELECT code FROM invoices WHERE contract_id = ? AND type = 'MONTHLY' AND period = ? AND status <> 'CANCELLED'",
      [c.id, period],
    );
    res.json({ contract: c, rent: rentLine(c, period), metered, fixed, existing_invoice: exists ? exists.code : null });
  } finally {
    conn.release();
  }
}));

/** Tiền phòng của kỳ: luôn tính trọn 1 tháng, không chia theo số ngày ở. */
function rentLine(contract, period) {
  const label = `Tiền phòng tháng ${period.slice(5)}/${period.slice(0, 4)}`;
  return { description: label, quantity: 1, unit_price: contract.rent_price };
}

// POST /api/invoices { contract_id, period, readings: { [service_id]: { old_index?, new_index } }, issue_date?, due_date? }
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['contract_id', 'period']);
  if (!PERIOD_RE.test(b.period)) throw badRequest('Kỳ hóa đơn phải có dạng YYYY-MM');
  const issue = b.issue_date && isDate(b.issue_date) ? b.issue_date : today();
  const due = b.due_date && isDate(b.due_date) ? b.due_date : addDays(issue, 10);
  if (due < issue) throw badRequest('Hạn thanh toán phải sau ngày lập');

  const result = await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [b.contract_id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'ACTIVE') throw conflict('Chỉ lập hóa đơn cho hợp đồng đang hiệu lực');
    if (b.period < c.start_date.slice(0, 7) || b.period > c.end_date.slice(0, 7)) throw badRequest('Kỳ hóa đơn nằm ngoài thời hạn hợp đồng');
    const [[leaving]] = await conn.query('SELECT id FROM terminations WHERE contract_id = ?', [c.id]);
    if (leaving) throw conflict('Hợp đồng đang làm thủ tục trả phòng, không lập thêm hóa đơn tháng');
    const [[dup]] = await conn.query(
      "SELECT id FROM invoices WHERE contract_id = ? AND type = 'MONTHLY' AND period = ? AND status <> 'CANCELLED'",
      [c.id, b.period],
    );
    if (dup) throw conflict(`Kỳ ${b.period} đã có hóa đơn`);
    // Hóa đơn đã hủy cùng kỳ: giải phóng khóa duy nhất để lập lại
    await conn.query(
      "UPDATE invoices SET period = NULL WHERE contract_id = ? AND type = 'MONTHLY' AND period = ? AND status = 'CANCELLED'",
      [c.id, b.period],
    );

    const lines = [rentLine(c, b.period), ...(await billing.meteredLines(conn, c.room_id, b.readings))];
    const [fixed] = await conn.query(
      "SELECT s.* FROM contract_services cs JOIN services s ON s.id = cs.service_id WHERE cs.contract_id = ? AND s.status = 'ACTIVE'",
      [c.id],
    );
    for (const s of fixed) lines.push({ service_id: s.id, description: s.name, quantity: 1, unit_price: s.unit_price });

    return billing.insertInvoice(conn, {
      contract_id: c.id, type: 'MONTHLY', period: b.period, issue_date: issue, due_date: due, created_by: req.user.id, lines,
    });
  });
  res.status(201).json(result);
}));

router.get('/:id', wrap(async (req, res) => {
  const inv = await queryOne(`${SELECT} WHERE i.id = ?`, [req.params.id]);
  if (!inv) throw notFound('Không tìm thấy hóa đơn');
  inv.details = await query('SELECT * FROM invoice_details WHERE invoice_id = ? ORDER BY id', [inv.id]);
  inv.payments = await query(
    `SELECT p.*, u.full_name AS received_by_name FROM payments p JOIN users u ON u.id = p.received_by
      WHERE p.invoice_id = ? ORDER BY p.paid_at`,
    [inv.id],
  );
  res.json(inv);
}));

// POST /api/invoices/:id/payments { amount, method, note } - Xác nhận thanh toán (hóa đơn tháng: chỉ Chủ trọ)
router.post('/:id/payments', wrap(async (req, res) => {
  requireFields(req.body, ['amount']);
  const method = oneOf(req.body.method || 'CASH', ['CASH', 'BANK_TRANSFER'], 'Hình thức thanh toán');
  const amount = toNumber(req.body.amount, 'Số tiền', { min: null });
  const result = await transaction(async (conn) => {
    const [[inv]] = await conn.query('SELECT * FROM invoices WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!inv) throw notFound('Không tìm thấy hóa đơn');
    if (inv.type === 'MONTHLY' && req.user.role !== 'OWNER') {
      throw new AppError(403, 'Chỉ Chủ trọ được duyệt thanh toán hóa đơn tháng');
    }
    if (inv.status === 'CANCELLED') throw conflict('Hóa đơn đã bị hủy');
    if (inv.status === 'PAID') throw conflict('Hóa đơn đã được thanh toán đủ');
    if (inv.type === 'SETTLEMENT') {
      const [[m]] = await conn.query('SELECT status FROM terminations WHERE settlement_invoice_id = ? FOR UPDATE', [inv.id]);
      if (!m || m.status !== 'APPROVED') throw conflict('Chủ trọ cần duyệt tất toán trước khi thu tiền hoặc hoàn cọc');
    }
    const [[{ paid }]] = await conn.query('SELECT COALESCE(SUM(amount),0) AS paid FROM payments WHERE invoice_id = ?', [inv.id]);
    if (Number(paid) !== 0) throw conflict('Hóa đơn đã có giao dịch; không hỗ trợ thanh toán nhiều lần');
    const remaining = Number(inv.total_amount) - Number(paid);
    if (remaining > 0 && amount !== remaining) {
      throw badRequest(`Phải thanh toán đủ số còn nợ một lần (${remaining.toLocaleString('vi-VN')} đ)`);
    }
    if (remaining < 0 && amount !== remaining) {
      throw badRequest(`Hóa đơn cần hoàn cho khách ${(-remaining).toLocaleString('vi-VN')} đ (nhập số âm ${remaining})`);
    }
    await conn.query(
      'INSERT INTO payments (invoice_id, amount, method, note, received_by) VALUES (?, ?, ?, ?, ?)',
      [inv.id, amount, method, req.body.note || null, req.user.id],
    );
    await billing.refreshInvoiceStatus(conn, inv.id);
    const [[after]] = await conn.query('SELECT status FROM invoices WHERE id = ?', [inv.id]);
    return { status: after.status, remaining: remaining - amount };
  });
  res.status(201).json({ message: 'Đã ghi nhận thanh toán', ...result });
}));

// Hủy hóa đơn lập sai - chỉ khi chưa có thanh toán
router.post('/:id/cancel', ownerOnly, wrap(async (req, res) => {
  const inv = await queryOne(`${SELECT} WHERE i.id = ?`, [req.params.id]);
  if (!inv) throw notFound('Không tìm thấy hóa đơn');
  if (inv.type === 'SETTLEMENT') throw conflict('Hóa đơn tất toán được xử lý trong chức năng Trả phòng');
  if (Number(inv.paid) !== 0) throw conflict('Hóa đơn đã có thanh toán, không thể hủy');
  await query("UPDATE invoices SET status = 'CANCELLED' WHERE id = ?", [inv.id]);
  res.json({ message: 'Đã hủy hóa đơn' });
}));

module.exports = router;