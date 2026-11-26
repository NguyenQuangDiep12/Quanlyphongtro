// Quản lý hồ sơ khách thuê
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, requireFields, badRequest, notFound, conflict, oneOf, isDate } = require('../utils/http');

router.get('/', wrap(async (req, res) => {
  const q = req.query.q ? `%${req.query.q}%` : null;
  res.json(await query(
    `SELECT t.*,
            (SELECT r.room_code FROM contracts c JOIN rooms r ON r.id = c.room_id
              WHERE c.tenant_id = t.id AND c.status = 'ACTIVE' LIMIT 1) AS current_room
       FROM tenants t
      ${q ? 'WHERE t.full_name LIKE ? OR t.identity_number LIKE ? OR t.phone LIKE ?' : ''}
      ORDER BY t.id DESC`,
    q ? [q, q, q] : [],
  ));
}));

router.get('/:id', wrap(async (req, res) => {
  const t = await queryOne('SELECT * FROM tenants WHERE id = ?', [req.params.id]);
  if (!t) throw notFound('Không tìm thấy khách thuê');
  t.contracts = await query(
    `SELECT c.id, c.code, c.start_date, c.end_date, c.status, r.room_code
       FROM contracts c JOIN rooms r ON r.id = c.room_id WHERE c.tenant_id = ? ORDER BY c.start_date DESC`,
    [t.id],
  );
  res.json(t);
}));

function fields(b) {
  requireFields(b, ['full_name', 'identity_number', 'phone']);
  if (!/^\d{9}$|^\d{12}$/.test(String(b.identity_number).trim())) throw badRequest('Số CMND/CCCD phải gồm 9 hoặc 12 chữ số');
  if (!/^0\d{9,10}$/.test(String(b.phone).trim())) throw badRequest('Số điện thoại không hợp lệ');
  if (b.date_of_birth && !isDate(b.date_of_birth)) throw badRequest('Ngày sinh không hợp lệ');
  if (b.gender) oneOf(b.gender, ['MALE', 'FEMALE', 'OTHER'], 'Giới tính');
  return [
    b.full_name.trim(), b.date_of_birth || null, b.gender || null, String(b.identity_number).trim(),
    String(b.phone).trim(), b.email || null, b.hometown || null, b.permanent_address || null, b.occupation || null,
  ];
}

router.post('/', wrap(async (req, res) => {
  const r = await query(
    `INSERT INTO tenants (full_name, date_of_birth, gender, identity_number, phone, email, hometown, permanent_address, occupation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    fields(req.body),
  );
  res.status(201).json(await queryOne('SELECT * FROM tenants WHERE id = ?', [r.insertId]));
}));

router.put('/:id', wrap(async (req, res) => {
  const r = await query(
    `UPDATE tenants SET full_name = ?, date_of_birth = ?, gender = ?, identity_number = ?, phone = ?, email = ?,
            hometown = ?, permanent_address = ?, occupation = ? WHERE id = ?`,
    [...fields(req.body), req.params.id],
  );
  if (!r.affectedRows) throw notFound('Không tìm thấy khách thuê');
  res.json(await queryOne('SELECT * FROM tenants WHERE id = ?', [req.params.id]));
}));

router.delete('/:id', wrap(async (req, res) => {
  const used = await queryOne('SELECT COUNT(*) AS n FROM registrations WHERE tenant_id = ?', [req.params.id]);
  if (used.n > 0) throw conflict('Khách đã có phiếu đăng ký/hợp đồng, không thể xóa');
  const r = await query('DELETE FROM tenants WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) throw notFound();
  res.json({ message: 'Đã xóa khách thuê' });
}));

module.exports = router;
