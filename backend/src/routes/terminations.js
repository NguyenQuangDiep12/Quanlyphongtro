// Trả phòng - tất toán - biên bản kết thúc hợp đồng (Chức năng 3)
const router = require('express').Router();
const { query, queryOne, transaction, pool } = require('../db');
const { wrap, requireFields, requireDate, toNumber, oneOf, badRequest, notFound, conflict, today, addDays } = require('../utils/http');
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
      `SELECT re.id AS room_equipment_id, e.name, re.quantity, re.condition FROM room_equipments re JOIN equipments e ON e.id = re.equipment_id
        WHERE re.room_id = ? AND re.condition IN ('GOOD','BROKEN','UNREPAIRABLE') ORDER BY e.name, re.id`,
      [c.room_id],
    );
    res.json({ contract: c, metered, unpaid_invoices: unpaid, equipments });
  } finally {
    conn.release();
  }
}));

// Ngày trả phòng được đăng ký trước tối đa bấy nhiêu ngày
const MAX_NOTICE_DAYS = 30;

function checkMoveOutDate(contract, moveOut) {
  requireDate(moveOut, 'Ngày trả phòng');
  if (moveOut < contract.start_date) throw badRequest('Ngày trả phòng trước ngày bắt đầu hợp đồng');
  if (moveOut > addDays(today(), MAX_NOTICE_DAYS)) throw badRequest(`Ngày trả phòng chỉ được sau hôm nay tối đa ${MAX_NOTICE_DAYS} ngày`);
}

/** Các tháng 'YYYY-MM' từ tháng bắt đầu đến tháng kết thúc (tính cả hai đầu). */
function monthsBetween(from, to) {
  const months = [];
  let [y, m] = from.split('-').map(Number);
  for (let p = from; p <= to; p = `${y}-${String(m).padStart(2, '0')}`) {
    months.push(p);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return months;
}

/**
 * Dòng chi tiết hóa đơn tất toán: mọi tháng chưa lập hóa đơn (tiền phòng + dịch vụ cố định),
 * tiền phòng tháng trả phòng tính theo ngày ở, điện nước, bồi thường và khấu trừ cọc.
 */
async function settlementLines(conn, c, { move_out_date: moveOut, readings, damage, note }) {
  const last = moveOut.slice(0, 7);
  const [billedRows] = await conn.query(
    "SELECT period FROM invoices WHERE contract_id = ? AND type = 'MONTHLY' AND status <> 'CANCELLED'", [c.id]);
  const billed = new Set(billedRows.map((r) => r.period));
  const [fixed] = await conn.query(
    "SELECT s.* FROM contract_services cs JOIN services s ON s.id = cs.service_id WHERE cs.contract_id = ? AND s.status = 'ACTIVE'", [c.id]);

  const lines = [];
  for (const period of monthsBetween(c.start_date.slice(0, 7), last)) {
    if (billed.has(period)) continue;
    const label = `${period.slice(5)}/${period.slice(0, 4)}`;
    if (period === last) {
      const dim = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5, 7), 0)).getUTCDate();
      const fromDay = c.start_date.slice(0, 7) === period ? Number(c.start_date.slice(8, 10)) : 1;
      const days = Number(moveOut.slice(8, 10)) - fromDay + 1;
      // Tính tiền từ số ngày rồi mới làm tròn đồng (không làm tròn hệ số)
      lines.push({ description: `Tiền phòng ${days}/${dim} ngày tháng ${label}`, quantity: 1, unit_price: Math.round((Number(c.rent_price) * days) / dim) });
    } else {
      lines.push({ description: `Tiền phòng tháng ${label}`, quantity: 1, unit_price: c.rent_price });
    }
    for (const s of fixed) lines.push({ service_id: s.id, description: `${s.name} tháng ${label}`, quantity: 1, unit_price: s.unit_price });
  }
  lines.push(...(await billing.meteredLines(conn, c.room_id, readings)));
  if (damage > 0) lines.push({ description: `Bồi thường hư hỏng: ${note || 'thiết bị'}`.slice(0, 255), quantity: 1, unit_price: damage });
  lines.push({ description: 'Khấu trừ tiền cọc', quantity: 1, unit_price: -Number(c.deposit_amount) });
  return lines;
}

// POST /api/terminations/preview - tính thử hóa đơn tất toán, không ghi dữ liệu
router.post('/preview', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['contract_id', 'move_out_date']);
  const damage = toNumber(b.damage_fee || 0, 'Tiền bồi thường');
  const c = await queryOne('SELECT * FROM contracts WHERE id = ?', [b.contract_id]);
  if (!c) throw notFound('Không tìm thấy hợp đồng');
  checkMoveOutDate(c, b.move_out_date);
  const conn = await pool.getConnection();
  try {
    const lines = await settlementLines(conn, c, { move_out_date: b.move_out_date, readings: b.readings, damage, note: b.equipment_note });
    const priced = lines.map((l) => ({ ...l, amount: Math.round(l.quantity * l.unit_price) }));
    res.json({ lines: priced, total: priced.reduce((sum, l) => sum + l.amount, 0) });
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
  const equipmentChecks = b.equipment_checks ?? [];
  if (!Array.isArray(equipmentChecks)) throw badRequest('Kết quả kiểm tra thiết bị không hợp lệ');

  const id = await transaction(async (conn) => {
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [b.contract_id]);
    if (!c) throw notFound('Không tìm thấy hợp đồng');
    if (c.status !== 'ACTIVE') throw conflict('Hợp đồng không ở trạng thái hiệu lực');
    checkMoveOutDate(c, b.move_out_date);
    const [[open]] = await conn.query("SELECT id FROM terminations WHERE contract_id = ?", [c.id]);
    if (open) throw conflict('Hợp đồng này đã có yêu cầu trả phòng');
    // Khách chỉ được trả phòng khi đã thanh toán hết các hóa đơn tháng
    const [[debt]] = await conn.query(
      "SELECT COUNT(*) AS n FROM invoices WHERE contract_id = ? AND status IN ('UNPAID','PARTIAL')",
      [c.id],
    );
    if (debt.n > 0) throw conflict('Khách còn hóa đơn chưa thanh toán, cần thu đủ trước khi trả phòng');

    const [installed] = await conn.query("SELECT * FROM room_equipments WHERE room_id = ? AND `condition` IN ('GOOD','BROKEN','UNREPAIRABLE') FOR UPDATE", [c.room_id]);
    if (equipmentChecks.length !== installed.length) throw badRequest('Cần ghi nhận kết quả kiểm tra cho từng thiết bị đang lắp trong phòng');
    const checkedIds = new Set();
    for (const check of equipmentChecks) {
      requireFields(check, ['room_equipment_id', 'condition_at_check']);
      oneOf(check.condition_at_check, ['GOOD', 'BROKEN', 'UNREPAIRABLE'], 'Tình trạng kiểm tra');
      const roomEquipmentId = Number(check.room_equipment_id);
      if (checkedIds.has(roomEquipmentId)) throw badRequest('Thiết bị bị lặp trong kết quả kiểm tra');
      checkedIds.add(roomEquipmentId);
      const item = installed.find((row) => Number(row.id) === roomEquipmentId);
      if (!item) throw badRequest('Thiết bị không thuộc phòng của hợp đồng');
      const note = String(check.notes || '').trim();
      if (check.condition_at_check !== 'GOOD' && !note) throw badRequest('Cần ghi chú tình trạng thiết bị bị hỏng');
      if (item.condition === 'UNREPAIRABLE' && check.condition_at_check === 'GOOD') throw conflict('Thiết bị đã xác nhận không thể sửa, cần xử lý theo quy trình thanh lý');
      if (check.condition_at_check === 'GOOD' && item.condition !== 'GOOD') {
        const [[openTicket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [item.id]);
        if (openTicket) throw conflict('Cần hoàn tất phiếu sửa chữa trước khi xác nhận thiết bị tốt');
      }
    }

    const lines = await settlementLines(conn, c, { move_out_date: b.move_out_date, readings: b.readings, damage, note: b.equipment_note });

    const inv = await billing.insertInvoice(conn, {
      contract_id: c.id, type: 'SETTLEMENT', period: null, issue_date: today(),
      due_date: addDays(today(), 3), created_by: req.user.id, lines,
    });
    const [r] = await conn.query(
      `INSERT INTO terminations (contract_id, settlement_invoice_id, move_out_date, equipment_note, damage_fee, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [c.id, inv.id, b.move_out_date, b.equipment_note || null, damage, req.user.id],
    );
    for (const check of equipmentChecks) {
      const item = installed.find((row) => Number(row.id) === Number(check.room_equipment_id));
      const note = String(check.notes || '').trim();
      await conn.query(
        'INSERT INTO termination_equipment_checks (termination_id, room_equipment_id, condition_at_check, notes, checked_by) VALUES (?, ?, ?, ?, ?)',
        [r.insertId, item.id, check.condition_at_check, note || null, req.user.id]);
      if (['BROKEN', 'UNREPAIRABLE'].includes(check.condition_at_check) && item.condition === 'GOOD') {
        await conn.query("UPDATE room_equipments SET `condition` = 'BROKEN' WHERE id = ?", [item.id]);
        const [[ticket]] = await conn.query("SELECT id FROM maintenance_records WHERE room_equipment_id = ? AND status IN ('REPORTED','PENDING_APPROVAL','APPROVED','IN_PROGRESS') LIMIT 1", [item.id]);
        if (!ticket) await conn.query(
          `INSERT INTO maintenance_records (room_id, equipment_id, room_equipment_id, source, description, cost, used_from_stock, status, created_by, reporter_id, reported_at)
           VALUES (?, ?, ?, 'TENANT_REPORT', ?, 0, 0, 'REPORTED', ?, ?, NOW())`,
          [c.room_id, item.equipment_id, item.id, `Phát hiện khi kiểm tra trả phòng${check.condition_at_check === 'UNREPAIRABLE' ? ' (đề xuất không thể sửa)' : ''}: ${note}`, req.user.id, req.user.id]);
      }
    }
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
    const [[{ n: paidCount }]] = await conn.query('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?', [m.settlement_invoice_id]);
    if (paidCount > 0) throw conflict('Hóa đơn tất toán đã có giao dịch, không thể từ chối');
    // Phiếu sửa chữa do chính lần kiểm tra này tạo và chưa ai xử lý -> hủy, trả thiết bị về "Tốt"
    const [tickets] = await conn.query(
      `SELECT mr.id, mr.room_equipment_id FROM maintenance_records mr
         JOIN termination_equipment_checks x ON x.room_equipment_id = mr.room_equipment_id AND x.termination_id = ?
        WHERE mr.status = 'REPORTED' AND mr.created_at >= ? AND mr.description LIKE 'Phát hiện khi kiểm tra trả phòng%'`,
      [m.id, m.created_at]);
    for (const t of tickets) {
      await conn.query('DELETE FROM maintenance_records WHERE id = ?', [t.id]);
      await conn.query("UPDATE room_equipments SET `condition` = 'GOOD' WHERE id = ? AND `condition` = 'BROKEN'", [t.room_equipment_id]);
    }
    await conn.query('DELETE FROM termination_equipment_checks WHERE termination_id = ?', [m.id]);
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
    const [[c]] = await conn.query('SELECT * FROM contracts WHERE id = ? FOR UPDATE', [m.contract_id]);
    const [[debt]] = await conn.query(
      "SELECT COUNT(*) AS n FROM invoices WHERE contract_id = ? AND status IN ('UNPAID','PARTIAL')", [c.id]);
    if (debt.n > 0) throw conflict('Khách còn hóa đơn chưa thanh toán, cần thu đủ trước khi lập biên bản');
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
  m.equipment_checks = await query(
    `SELECT x.*, e.name AS equipment_name, re.quantity, u.full_name AS checked_by_name
       FROM termination_equipment_checks x JOIN room_equipments re ON re.id = x.room_equipment_id
       JOIN equipments e ON e.id = re.equipment_id JOIN users u ON u.id = x.checked_by
      WHERE x.termination_id = ? ORDER BY e.name, re.id`, [m.id]);
  res.json(m);
}));

module.exports = router;