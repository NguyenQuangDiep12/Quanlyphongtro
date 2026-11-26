// Trả phòng - tất toán - biên bản kết thúc hợp đồng (Chức năng 3)
const router = require('express').Router();
const { query, queryOne, transaction, pool } = require('../db');
const { wrap, requireFields, requireDate, toNumber, badRequest, notFound, conflict, today, addDays } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');
const billing = require('../services/billing');

const SELECT = `SELECT m.*, c.code AS contract_code, c.deposit_amount, c.rent_price, r.room_code, t.full_name AS tenant_name,
                       i.code AS invoice_code, i.total_amount AS invoice_total, i.status AS invoice_status,
                       COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id), 0) AS invoice_paid,
                       u.full_name AS created_by_name, a.full_name AS approved_by_name
                  FROM terminations m
                  JOIN contracts c ON c.id = m.contract_id
                  JOIN rooms r ON r.id = c.room_id
                  JOIN tenants t ON t.id = c.tenant_id
                  LEFT JOIN invoices i ON i.id = m.settlement_invoice_id
                  JOIN users u ON u.id = m.created_by
                  LEFT JOIN users a ON a.id = m.approved_by`;

router.get('/', wrap(async (req, res) => {
  res.json(await query(`${SELECT} ORDER BY m.id DESC`));
}));

router.get('/prepare', wrap(async (req, res) => {
  const c = await queryOne(
    `SELECT c.*, r.room_code, t.full_name AS tenant_name FROM contracts c
       JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id WHERE c.id = ?`,
    [req.query.contract_id],
  );
  if (!c) throw notFound('Không tìm thấy hợp đồng');
  const conn = await pool.getConnection();
  try {
    const [metered] = await conn.query("SELECT * FROM services WHERE type = 'METERED' AND status = 'ACTIVE' ORDER BY id");
    for (const s of metered) s.old_index = await billing.lastMeterIndex(conn, c.room_id, s.id);
    const [unpaid] = await conn.query(
      "SELECT code, period, status FROM invoices WHERE contract_id = ? AND status IN ('UNPAID','PARTIAL')",
      [c.id],
    );
    const [equipments] = await conn.query(
      `SELECT e.name, re.quantity, re.condition FROM room_equipments re JOIN equipments e ON e.id = re.equipment_id WHERE re.room_id = ?`,
      [c.room_id],
    );
    res.json({ contract: c, metered, unpaid_invoices: unpaid, equipments });
  } finally {
    conn.release();
  }
}));

// POST /api/terminations { contract_id, move_out_date, readings, damage_fee, equipment_note }
router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['contract_id', 'move_out_date']);
  requireDate(b.move_out_date, 'Ngày trả phòng');
  const damage = toNumber(b.damage_fee ?? 0, 'Tiền bồi thường');

  const id = await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [b.contract_id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'ACTIVE') throw conflict('Hợp đồng không ở trạng thái hiệu lực');
    if (b.move_out_date < c.start_date) throw badRequest('Ngày trả phòng trước ngày bắt đầu hợp đồng');
    const [[open]] = await conn.query("SELECT id FROM terminations WHERE contract_id = ?", [c.id]);
    if (open) throw conflict('Hợp đồng này đã có yêu cầu trả phòng');
    // Khách chỉ được trả phòng khi đã thanh toán hết các hóa đơn tháng
    const [[debt]] = await conn.query(
      "SELECT COUNT(*) AS n FROM invoices WHERE contract_id = ? AND status IN ('UNPAID','PARTIAL')",
      [c.id],
    );
    if (debt.n > 0) throw conflict('Khách còn hóa đơn chưa thanh toán, cần thu đủ trước khi trả phòng');

    const lines = [];
    // Tiền phòng những ngày ở của tháng trả phòng (nếu tháng đó chưa lập hóa đơn)
    const period = b.move_out_date.slice(0, 7);
    const [[billed]] = await conn.query(
      "SELECT id FROM invoices WHERE contract_id = ? AND type = 'MONTHLY' AND period = ? AND status <> 'CANCELLED'",
      [c.id, period],
    );
    if (!billed) {
      const dim = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).getUTCDate();
      const fromDay = c.start_date.slice(0, 7) === period ? Number(c.start_date.slice(8, 10)) : 1;
      const days = Number(b.move_out_date.slice(8, 10)) - fromDay + 1;
      lines.push({
        description: `Tiền phòng ${days} ngày tháng ${period.slice(5)}/${period.slice(0, 4)}`,
        quantity: Math.round((days / dim) * 100) / 100,
        unit_price: c.rent_price,
      });
    }
    lines.push(...(await billing.meteredLines(conn, c.room_id, b.readings)));
    if (damage > 0) lines.push({ description: `Bồi thường hư hỏng: ${b.equipment_note || 'thiết bị'}`, quantity: 1, unit_price: damage });
    lines.push({ description: 'Khấu trừ tiền cọc', quantity: 1, unit_price: -Number(c.deposit_amount) });

    const inv = await billing.insertInvoice(conn, {
      contract_id: c.id, type: 'SETTLEMENT', period: null, issue_date: today(),
      due_date: addDays(today(), 3), created_by: req.user.id, lines,
    });
    const [r] = await conn.query(
      `INSERT INTO terminations (contract_id, settlement_invoice_id, move_out_date, equipment_note, damage_fee, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [c.id, inv.id, b.move_out_date, b.equipment_note || null, damage, req.user.id],
    );
    return r.insertId;
  });
  res.status(201).json(await queryOne(`${SELECT} WHERE m.id = ?`, [id]));
}));

// Chủ trọ duyệt hóa đơn tất toán
router.post('/:id/approve', ownerOnly, wrap(async (req, res) => {
  const r = await query(
    "UPDATE terminations SET status = 'APPROVED', approved_by = ? WHERE id = ? AND status = 'PENDING_APPROVAL'",
    [req.user.id, req.params.id],
  );
  if (!r.affectedRows) throw conflict('Yêu cầu không ở trạng thái chờ duyệt');
  res.json({ message: 'Đã duyệt tất toán' });
}));

// Chủ trọ từ chối: hủy hóa đơn tất toán và xóa yêu cầu để nhân viên lập lại
router.post('/:id/reject', ownerOnly, wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM terminations WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!m) throw notFound();
    if (m.status !== 'PENDING_APPROVAL') throw conflict('Yêu cầu không ở trạng thái chờ duyệt');
    await conn.query('DELETE FROM terminations WHERE id = ?', [m.id]);
    await conn.query("UPDATE invoices SET status = 'CANCELLED' WHERE id = ?", [m.settlement_invoice_id]);
  });
  res.json({ message: 'Đã từ chối, nhân viên cần kiểm tra và lập lại hóa đơn tất toán' });
}));

// Hoàn tất: hóa đơn tất toán đã thanh toán/hoàn cọc -> kết thúc hợp đồng, phòng về "Trống"
router.post('/:id/complete', wrap(async (req, res) => {
  await transaction(async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM terminations WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!m) throw notFound();
    if (m.status !== 'APPROVED') throw conflict('Hóa đơn tất toán chưa được Chủ trọ duyệt');
    const [[inv]] = await conn.query('SELECT * FROM invoices WHERE id = ? FOR UPDATE', [m.settlement_invoice_id]);
    if (inv.status !== 'PAID') {
      throw conflict(Number(inv.total_amount) > 0
        ? 'Khách chưa thanh toán đủ hóa đơn tất toán'
        : 'Chưa ghi nhận hoàn tiền cọc cho khách');
    }
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ?', [m.contract_id]);
    await conn.query("UPDATE contracts SET status = 'ENDED' WHERE id = ?", [c.id]);
    await conn.query("UPDATE rooms SET status = 'AVAILABLE' WHERE id = ?", [c.room_id]);
    await conn.query("UPDATE terminations SET status = 'COMPLETED', completed_at = NOW() WHERE id = ?", [m.id]);
  });
  res.json({ message: 'Đã lập biên bản kết thúc hợp đồng, phòng chuyển về trạng thái trống' });
}));

router.get('/:id', wrap(async (req, res) => {
  const m = await queryOne(`${SELECT} WHERE m.id = ?`, [req.params.id]);
  if (!m) throw notFound();
  m.details = await query('SELECT * FROM invoice_details WHERE invoice_id = ? ORDER BY id', [m.settlement_invoice_id]);
  res.json(m);
}));

module.exports = router;
