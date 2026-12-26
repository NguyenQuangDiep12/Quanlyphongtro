const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, requireFields, badRequest, AppError } = require('../utils/http');
const { verifyPassword, hashPassword, createToken } = require('../utils/security');
const { authenticate } = require('../middleware/auth');

// POST /api/auth/login  { username, password }
router.post('/login', wrap(async (req, res) => {
  requireFields(req.body, ['username', 'password']);
  const user = await queryOne('SELECT * FROM users WHERE username = ?', [req.body.username.trim()]);
  if (!user || !verifyPassword(req.body.password, user.password_hash)) {
    throw new AppError(401, 'Sai tên đăng nhập hoặc mật khẩu');
  }
  if (user.status !== 'ACTIVE') throw new AppError(403, 'Sai tên đăng nhập hoặc mật khẩu');
  res.json({
    token: createToken(user),
    user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role },
  });
}));

// GET /api/auth/me
router.get('/me', authenticate, (req, res) => res.json(req.user));

// POST /api/auth/change-password  { old_password, new_password }
router.post('/change-password', authenticate, wrap(async (req, res) => {
  requireFields(req.body, ['old_password', 'new_password']);
  if (String(req.body.new_password).length < 6) throw badRequest('Mật khẩu mới phải có ít nhất 6 ký tự');
  const user = await queryOne('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!verifyPassword(req.body.old_password, user.password_hash)) throw badRequest('Mật khẩu cũ không đúng');
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(req.body.new_password), req.user.id]);
  res.json({ message: 'Đổi mật khẩu thành công' });
}));

module.exports = router;
