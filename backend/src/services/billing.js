// Nghiệp vụ dùng chung: sinh mã, tính hóa đơn, cập nhật trạng thái thanh toán
const crypto = require('crypto');
const { badRequest } = require('../utils/http');

const tempCode = () => 'TMP' + crypto.randomBytes(6).toString('hex');

/** Sau khi INSERT với mã tạm, đặt mã chính thức theo id: PDK0001, HD00012... */
async function assignCode(conn, table, id, prefix, width = 4) {
  const code = prefix + String(id).padStart(width, '0');
  await conn.query(`UPDATE ${table} SET code = ? WHERE id = ?`, [code, id]);
  return code;
}

/** Chỉ số công tơ gần nhất của một dịch vụ đo đếm tại một phòng (0 nếu chưa có). */
async function lastMeterIndex(conn, roomId, serviceId) {
  const [rows] = await conn.query(
    `SELECT d.new_index FROM invoice_details d
       JOIN invoices i ON i.id = d.invoice_id
       JOIN contracts c ON c.id = i.contract_id
      WHERE c.room_id = ? AND d.service_id = ? AND d.new_index IS NOT NULL AND i.status <> 'CANCELLED'
      ORDER BY i.issue_date DESC, i.id DESC LIMIT 1`,
    [roomId, serviceId],
  );
  return rows.length ? Number(rows[0].new_index) : 0;
}

/**
 * Tạo các dòng chi tiết cho dịch vụ đo đếm (điện, nước) từ chỉ số mới.
 * readings: { [service_id]: { new_index } }; old readings are server-calculated.
 */
async function meteredLines(conn, roomId, readings = {}) {
  const [services] = await conn.query("SELECT * FROM services WHERE type = 'METERED' AND status = 'ACTIVE' ORDER BY id");
  const lines = [];
  for (const s of services) {
    const r = readings[s.id];
    if (!r || r.new_index === undefined || r.new_index === '') {
      throw badRequest(`Chưa nhập chỉ số mới cho dịch vụ "${s.name}"`);
    }
    if (r.old_index !== undefined && r.old_index !== '') throw badRequest('Không thể điều chỉnh chỉ số cũ sau khi lập hóa đơn');
    const oldIndex = await lastMeterIndex(conn, roomId, s.id);
    const newIndex = Number(r.new_index);
    if (!Number.isFinite(newIndex) || !Number.isFinite(oldIndex)) throw badRequest(`Chỉ số "${s.name}" phải là số`);
    if (newIndex < oldIndex) throw badRequest(`Chỉ số mới của "${s.name}" (${newIndex}) nhỏ hơn chỉ số cũ (${oldIndex})`);
    lines.push({
      service_id: s.id,
      description: `${s.name} (${oldIndex} → ${newIndex} ${s.unit})`,
      old_index: oldIndex,
      new_index: newIndex,
      quantity: newIndex - oldIndex,
      unit_price: s.unit_price,
    });
  }
  return lines;
}

/** Ghi hóa đơn + chi tiết, tính tổng tiền. Trả về { id, code, total }. */
async function insertInvoice(conn, { contract_id, type, period, issue_date, due_date, created_by, lines }) {
  if (!lines.length) throw badRequest('Hóa đơn phải có ít nhất một dòng chi tiết');
  const [res] = await conn.query(
    `INSERT INTO invoices (code, contract_id, type, period, issue_date, due_date, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tempCode(), contract_id, type, period || null, issue_date, due_date, created_by],
  );
  const id = res.insertId;
  const code = await assignCode(conn, 'invoices', id, type === 'SETTLEMENT' ? 'TT' : 'HD', 5);
  for (const l of lines) {
    await conn.query(
      `INSERT INTO invoice_details (invoice_id, service_id, description, old_index, new_index, quantity, unit_price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, l.service_id || null, l.description, l.old_index ?? null, l.new_index ?? null, l.quantity, l.unit_price],
    );
  }
  await conn.query(
    'UPDATE invoices SET total_amount = (SELECT COALESCE(SUM(amount),0) FROM invoice_details WHERE invoice_id = ?) WHERE id = ?',
    [id, id],
  );
  const total = await refreshInvoiceStatus(conn, id);
  return { id, code, total };
}

/** Cập nhật trạng thái hóa đơn theo tổng tiền đã thanh toán. Trả về total_amount. */
async function refreshInvoiceStatus(conn, invoiceId) {
  const [[inv]] = await conn.query(
    `SELECT i.total_amount, i.status, COALESCE(SUM(p.amount),0) AS paid
       FROM invoices i LEFT JOIN payments p ON p.invoice_id = i.id
      WHERE i.id = ? GROUP BY i.id`,
    [invoiceId],
  );
  if (!inv || inv.status === 'CANCELLED') return inv ? Number(inv.total_amount) : 0;
  const total = Number(inv.total_amount);
  const paid = Number(inv.paid);
  let status;
  if (total > 0) status = paid >= total ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
  else status = paid === total ? 'PAID' : 'UNPAID';   // tổng <= 0: cần ghi nhận hoàn tiền cho khách
  await conn.query('UPDATE invoices SET status = ? WHERE id = ?', [status, invoiceId]);
  return total;
}

module.exports = { tempCode, assignCode, lastMeterIndex, meteredLines, insertInvoice, refreshInvoiceStatus };
