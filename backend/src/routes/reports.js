// Financial and operational reporting.
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, today, notFound } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');

router.get('/summary', wrap(async (req, res) => {
  const month = today().slice(0, 7);
  const rooms = await query('SELECT status, COUNT(*) AS n FROM rooms GROUP BY status');
  const byStatus = Object.fromEntries(rooms.map((r) => [r.status, Number(r.n)]));
  const pending = await queryOne(
    `SELECT (SELECT COUNT(*) FROM contracts WHERE status = 'PENDING_APPROVAL') AS contracts,
            (SELECT COUNT(*) FROM maintenance_records WHERE status = 'PENDING_APPROVAL' AND rejection_reason IS NULL) AS maintenance,
            (SELECT COUNT(*) FROM terminations WHERE status = 'PENDING_APPROVAL') AS terminations,
            (SELECT COUNT(*) FROM registrations WHERE status = 'PENDING') AS registrations`,
  );
  const expiring = await query(
    `SELECT c.id, c.code, c.end_date, r.room_code, t.full_name AS tenant_name
       FROM contracts c JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id
      WHERE c.status = 'ACTIVE' AND c.end_date <= DATE_ADD(CURDATE(), INTERVAL 30 DAY) ORDER BY c.end_date`,
  );
  const response = {
    month,
    rooms: {
      total: rooms.reduce((s, r) => s + Number(r.n), 0), available: byStatus.AVAILABLE || 0,
      occupied: byStatus.OCCUPIED || 0, maintenance: byStatus.MAINTENANCE || 0,
    },
    pending, expiring_contracts: expiring,
  };
  if (req.user.role === 'OWNER') {
    const revenue = await queryOne(
      `SELECT COALESCE(SUM(p.amount),0) AS v FROM payments p JOIN invoices i ON i.id = p.invoice_id
        WHERE p.amount > 0 AND i.status <> 'CANCELLED' AND DATE_FORMAT(p.paid_at, '%Y-%m') = ?`, [month]);
    const debt = await queryOne(
      `SELECT COUNT(*) AS n, COALESCE(SUM(GREATEST(i.total_amount - COALESCE(p.paid,0),0)),0) AS v
         FROM invoices i LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments GROUP BY invoice_id) p ON p.invoice_id = i.id
        WHERE i.status <> 'CANCELLED' AND i.total_amount > COALESCE(p.paid,0) AND i.total_amount > 0
          AND NOT EXISTS (SELECT 1 FROM terminations x WHERE x.settlement_invoice_id = i.id AND x.status = 'PENDING_APPROVAL')`);
    response.revenue_this_month = Number(revenue.v);
    response.debt = { count: Number(debt.n), amount: Number(debt.v) };
  }
  res.json(response);
}));

// Invoice issuance follows issue_date; cash movements follow payment date.
router.get('/revenue', ownerOnly, wrap(async (req, res) => {
  const year = /^\d{4}$/.test(req.query.year || '') ? req.query.year : today().slice(0, 4);
  // Phát sinh của hóa đơn tất toán là các khoản phí (chưa trừ cọc), chỉ tính khi đã được duyệt
  const billed = await query(
    `SELECT MONTH(i.issue_date) AS m,
            SUM(i.total_amount + CASE WHEN i.type = 'SETTLEMENT' THEN c.deposit_amount ELSE 0 END) AS v
       FROM invoices i JOIN contracts c ON c.id = i.contract_id
      WHERE i.status <> 'CANCELLED' AND YEAR(i.issue_date) = ? AND NOT EXISTS (SELECT 1 FROM terminations x WHERE x.settlement_invoice_id = i.id AND x.status = 'PENDING_APPROVAL')
      GROUP BY MONTH(i.issue_date)`, [year]);
  // Tiền cọc thực nhận theo ngày thu (phiếu đã hủy coi như đã trả lại, không tính)
  const deposits = await query(
    `SELECT MONTH(deposit_paid_at) AS m, SUM(deposit_amount) AS v FROM registrations
      WHERE status <> 'CANCELLED' AND YEAR(deposit_paid_at) = ? GROUP BY MONTH(deposit_paid_at)`, [year]);
  const cash = await query(
    `SELECT MONTH(p.paid_at) AS m,
            SUM(CASE WHEN p.amount > 0 THEN p.amount ELSE 0 END) AS collected,
            SUM(CASE WHEN p.amount < 0 THEN -p.amount ELSE 0 END) AS refund
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
      WHERE i.status <> 'CANCELLED' AND YEAR(p.paid_at) = ? GROUP BY MONTH(p.paid_at)`, [year]);
  const maintenance = await query(
    `SELECT MONTH(completed_at) AS m, SUM(actual_cost) AS v, COUNT(actual_cost) AS entries FROM maintenance_records
      WHERE status = 'DONE' AND actual_cost IS NOT NULL AND YEAR(completed_at) = ? GROUP BY MONTH(completed_at)`, [year]);
  const pick = (rows, month, key = 'v') => Number((rows.find((r) => Number(r.m) === month) || {})[key] || 0);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    const monthBilled = pick(billed, m);
    const collected = pick(cash, m, 'collected');
    const refund = pick(cash, m, 'refund');
    const deposit = pick(deposits, m);
    const maintenance_cost = pick(maintenance, m);
    const maintenance_cost_entries = pick(maintenance, m, 'entries');
    return { month: m, billed: monthBilled, collected, deposit, refund, maintenance_cost, maintenance_cost_entries, net: collected + deposit - refund - maintenance_cost };
  });
  const totals = months.reduce((sum, m) => ({
    billed: sum.billed + m.billed, collected: sum.collected + m.collected,
    deposit: sum.deposit + m.deposit, refund: sum.refund + m.refund, maintenance_cost: sum.maintenance_cost + m.maintenance_cost,
    net: sum.net + m.net,
  }), { billed: 0, collected: 0, deposit: 0, refund: 0, maintenance_cost: 0, net: 0 });
  res.json({ year: Number(year), months, totals });
}));

router.get('/debts', ownerOnly, wrap(async (req, res) => {
  res.json(await query(
    `SELECT i.id, i.code, i.period, i.type, i.issue_date, i.due_date, i.status AS invoice_status,
            i.total_amount, r.id AS room_id, r.room_code, t.full_name AS tenant_name, t.phone,
            COALESCE(p.paid,0) AS paid,
            GREATEST(i.total_amount - COALESCE(p.paid,0),0) AS remaining,
            CASE WHEN i.total_amount <= COALESCE(p.paid,0) THEN 'PAID'
                 WHEN i.due_date < CURDATE() THEN 'OVERDUE'
                 WHEN i.due_date = CURDATE() THEN 'DUE'
                 ELSE 'NOT_DUE' END AS receivable_status
       FROM invoices i JOIN contracts c ON c.id = i.contract_id
       JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments GROUP BY invoice_id) p ON p.invoice_id = i.id
      WHERE i.status <> 'CANCELLED' AND i.total_amount > COALESCE(p.paid,0) AND i.total_amount > 0
        AND NOT EXISTS (SELECT 1 FROM terminations x WHERE x.settlement_invoice_id = i.id AND x.status = 'PENDING_APPROVAL')
      ORDER BY CASE WHEN i.total_amount <= COALESCE(p.paid,0) THEN 3 WHEN i.due_date < CURDATE() THEN 1 WHEN i.due_date = CURDATE() THEN 2 ELSE 0 END, i.due_date`,
  ));
}));

router.get('/rooms', wrap(async (req, res) => {
  res.json(await query(
    `SELECT r.id, r.room_code, r.status, r.price, t.full_name AS tenant_name, c.end_date,
            COALESCE(SUM(CASE WHEN re.condition IN ('GOOD','BROKEN','UNREPAIRABLE') THEN re.quantity ELSE 0 END),0) AS equipment_count,
            COALESCE(SUM(CASE WHEN re.condition IN ('BROKEN','UNREPAIRABLE') THEN re.quantity ELSE 0 END),0) AS broken_count
       FROM rooms r LEFT JOIN contracts c ON c.open_room_id = r.id
       LEFT JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN room_equipments re ON re.room_id = r.id
      GROUP BY r.id, t.full_name, c.end_date ORDER BY r.room_code`,
  ));
}));

router.get('/rooms/:id/equipments', wrap(async (req, res) => {
  const room = await queryOne('SELECT id FROM rooms WHERE id = ?', [req.params.id]);
  if (!room) throw notFound('Không tìm thấy phòng');
  res.json(await query(
    `SELECT re.id, re.equipment_id, e.name, e.unit, re.quantity, re.condition, re.installed_at,
            m.id AS maintenance_ticket_id, m.status AS maintenance_status, m.description AS maintenance_description
       FROM room_equipments re JOIN equipments e ON e.id = re.equipment_id
       LEFT JOIN maintenance_records m ON m.room_equipment_id = re.id AND m.status IN ('PENDING_APPROVAL','APPROVED')
      WHERE re.room_id = ? AND re.condition IN ('GOOD','BROKEN','UNREPAIRABLE')
      ORDER BY (re.condition IN ('BROKEN','UNREPAIRABLE')) DESC, e.name, re.id`, [room.id]));
}));

module.exports = router;