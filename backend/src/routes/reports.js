// Báo cáo, thống kê (Chức năng 4)
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, today } = require('../utils/http');

// Số liệu tổng quan cho trang chủ
router.get('/summary', wrap(async (req, res) => {
  const month = today().slice(0, 7);
  const rooms = await query('SELECT status, COUNT(*) AS n FROM rooms GROUP BY status');
  const byStatus = Object.fromEntries(rooms.map((r) => [r.status, r.n]));
  const revenue = await queryOne(
    "SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE amount > 0 AND DATE_FORMAT(paid_at, '%Y-%m') = ?",
    [month],
  );
  const debt = await queryOne(
    `SELECT COUNT(*) AS n, COALESCE(SUM(i.total_amount - COALESCE(p.paid,0)),0) AS v
       FROM invoices i LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments GROUP BY invoice_id) p ON p.invoice_id = i.id
      WHERE i.status IN ('UNPAID','PARTIAL') AND i.total_amount > 0`,
  );
  const pending = await queryOne(
    `SELECT (SELECT COUNT(*) FROM contracts WHERE status = 'PENDING_APPROVAL') AS contracts,
            (SELECT COUNT(*) FROM maintenance_records WHERE status = 'PENDING_APPROVAL') AS maintenance,
            (SELECT COUNT(*) FROM terminations WHERE status = 'PENDING_APPROVAL') AS terminations,
            (SELECT COUNT(*) FROM registrations WHERE status = 'PENDING') AS registrations`,
  );
  const expiring = await query(
    `SELECT c.id, c.code, c.end_date, r.room_code, t.full_name AS tenant_name
       FROM contracts c JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id
      WHERE c.status = 'ACTIVE' AND c.end_date <= DATE_ADD(CURDATE(), INTERVAL 30 DAY) ORDER BY c.end_date`,
  );
  res.json({
    month,
    rooms: {
      total: rooms.reduce((s, r) => s + r.n, 0),
      available: byStatus.AVAILABLE || 0,
      occupied: byStatus.OCCUPIED || 0,
      maintenance: byStatus.MAINTENANCE || 0,
    },
    revenue_this_month: revenue.v,
    debt: { count: debt.n, amount: debt.v },
    pending,
    expiring_contracts: expiring,
  });
}));

// Doanh thu theo tháng trong năm: số tiền lập hóa đơn và số tiền thực thu
router.get('/revenue', wrap(async (req, res) => {
  const year = /^\d{4}$/.test(req.query.year || '') ? req.query.year : today().slice(0, 4);
  const billed = await query(
    `SELECT MONTH(issue_date) AS m, SUM(GREATEST(total_amount,0)) AS v FROM invoices
      WHERE status <> 'CANCELLED' AND YEAR(issue_date) = ? GROUP BY MONTH(issue_date)`,
    [year],
  );
  const collected = await query(
    `SELECT MONTH(paid_at) AS m, SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS v,
            SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS refund
       FROM payments WHERE YEAR(paid_at) = ? GROUP BY MONTH(paid_at)`,
    [year],
  );
  const maintenance = await query(
    `SELECT MONTH(completed_at) AS m, SUM(cost) AS v FROM maintenance_records
      WHERE status = 'DONE' AND YEAR(completed_at) = ? GROUP BY MONTH(completed_at)`,
    [year],
  );
  const pick = (rows, m, key = 'v') => Number((rows.find((r) => r.m === m) || {})[key] || 0);
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    return {
      month: m,
      billed: pick(billed, m),
      collected: pick(collected, m),
      refund: pick(collected, m, 'refund'),
      maintenance_cost: pick(maintenance, m),
    };
  });
  res.json({ year: Number(year), months });
}));

// Công nợ: hóa đơn chưa thanh toán đủ
router.get('/debts', wrap(async (req, res) => {
  res.json(await query(
    `SELECT i.id, i.code, i.period, i.type, i.due_date, i.total_amount, r.room_code, t.full_name AS tenant_name, t.phone,
            COALESCE(p.paid,0) AS paid, i.total_amount - COALESCE(p.paid,0) AS remaining,
            DATEDIFF(CURDATE(), i.due_date) AS overdue_days
       FROM invoices i
       JOIN contracts c ON c.id = i.contract_id JOIN rooms r ON r.id = c.room_id JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments GROUP BY invoice_id) p ON p.invoice_id = i.id
      WHERE i.status IN ('UNPAID','PARTIAL') AND i.total_amount > 0
      ORDER BY i.due_date`,
  ));
}));

// Tình trạng phòng và cơ sở vật chất
router.get('/rooms', wrap(async (req, res) => {
  res.json(await query(
    `SELECT r.room_code, r.status, r.price, t.full_name AS tenant_name, c.end_date,
            COALESCE(SUM(re.quantity),0) AS equipment_count,
            COALESCE(SUM(CASE WHEN re.condition = 'BROKEN' THEN re.quantity END),0) AS broken_count
       FROM rooms r
       LEFT JOIN contracts c ON c.open_room_id = r.id
       LEFT JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN room_equipments re ON re.room_id = r.id
      GROUP BY r.id, t.full_name, c.end_date ORDER BY r.room_code`,
  ));
}));

module.exports = router;
