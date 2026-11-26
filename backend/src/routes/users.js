// Quản lý nhân viên - chỉ Chủ trọ
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, requireFields, badRequest, notFound, oneOf } = require('../utils/http');
const { hashPassword } = require('../utils/security');
const { ownerOnly } = require('../middleware/auth');

router.use(ownerOnly);

const COLS = 'id, username, full_name, phone, address, gender, position, hired_date, role, status, created_at';

router.get('/', wrap(async (req, res) => {
  res.json(await query(`SELECT ${COLS} FROM users ORDER BY role, id`));
}));

function fields(b) {
  if (b.gender) oneOf(b.gender, ['MALE', 'FEMALE', 'OTHER'], 'Giới tính');
  return [b.full_name, b.phone || null, b.address || null, b.gender || null, b.position || null, b.hired_date || null];
}

router.post('/', wrap(async (req, res) => {
  const b = req.body;
  requireFields(b, ['username', 'password', 'full_name']);
  if (!/^[a-zA-Z0-9_.]{3,50}$/.test(b.username)) throw badRequest('Tên đăng nhập 3-50 ký tự, chỉ gồm chữ, số, dấu _ và .');
  if (String(b.password).length < 6) throw badRequest('Mật khẩu phải có ít nhất 6 ký tự');
  const r = await query(
    `INSERT INTO users (full_name, phone, address, gender, position, hired_date, username, password_hash, role)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'STAFF')`,
    [...fields(b), b.username, hashPassword(b.password)],
  );
  res.status(201).json(await queryOne(`SELECT ${COLS} FROM users WHERE id = ?`, [r.insertId]));
}));

router.put('/:id', wrap(async (req, res) => {
  requireFields(req.body, ['full_name']);
  const r = await query(
    'UPDATE users SET full_name = ?, phone = ?, address = ?, gender = ?, position = ?, hired_date = ? WHERE id = ?',
    [...fields(req.body), req.params.id],
  );
  if (!r.affectedRows) throw notFound();
  res.json(await queryOne(`SELECT ${COLS} FROM users WHERE id = ?`, [req.params.id]));
}));

// Khóa / mở khóa tài khoản
router.patch('/:id/status', wrap(async (req, res) => {
  const status = oneOf(req.body.status, ['ACTIVE', 'LOCKED'], 'Trạng thái');
  if (Number(req.params.id) === req.user.id) throw badRequest('Không thể tự khóa tài khoản của mình');
  const r = await query("UPDATE users SET status = ? WHERE id = ? AND role = 'STAFF'", [status, req.params.id]);
  if (!r.affectedRows) throw notFound('Không tìm thấy nhân viên');
  res.json({ message: 'Đã cập nhật trạng thái' });
}));

router.post('/:id/reset-password', wrap(async (req, res) => {
  requireFields(req.body, ['password']);
  if (String(req.body.password).length < 6) throw badRequest('Mật khẩu phải có ít nhất 6 ký tự');
  const r = await query('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(req.body.password), req.params.id]);
  if (!r.affectedRows) throw notFound();
  res.json({ message: 'Đã đặt lại mật khẩu' });
}));

module.exports = router;
