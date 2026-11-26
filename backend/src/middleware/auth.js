const { verifyToken } = require('../utils/security');
const { AppError } = require('../utils/http');
const { queryOne } = require('../db');

/** Xác thực: yêu cầu header Authorization: Bearer <token>. */
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const payload = verifyToken(token);
    if (!payload) throw new AppError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
    const user = await queryOne('SELECT id, username, full_name, role, status FROM users WHERE id = ?', [payload.id]);
    if (!user || user.status !== 'ACTIVE') throw new AppError(401, 'Tài khoản không tồn tại hoặc đã bị khóa');
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

/** Phân quyền: chỉ cho phép các vai trò được liệt kê. */
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) return next(new AppError(403, 'Bạn không có quyền thực hiện chức năng này'));
  next();
};

module.exports = { authenticate, requireRole, ownerOnly: requireRole('OWNER') };
