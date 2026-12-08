// Tiện ích chung cho xử lý request/response

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const badRequest = (msg) => new AppError(400, msg);
const notFound = (msg = 'Không tìm thấy dữ liệu') => new AppError(404, msg);
const conflict = (msg) => new AppError(409, msg);

/** Bọc handler async để lỗi được chuyển tới error middleware. */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Kiểm tra các trường bắt buộc trong body. */
function requireFields(body, fields) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || String(body[f]).trim() === '');
  if (missing.length) throw badRequest(`Thiếu thông tin bắt buộc: ${missing.join(', ')}`);
}

/** Ép kiểu số, kiểm tra không âm (mặc định) hoặc theo min. */
function toNumber(value, name, { min = 0, integer = false } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw badRequest(`${name} phải là số`);
  if (integer && !Number.isInteger(n)) throw badRequest(`${name} phải là số nguyên`);
  if (min !== null && n < min) throw badRequest(`${name} không được nhỏ hơn ${min}`);
  return n;
}

function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(value));
}

function requireDate(value, name) {
  if (!isDate(value)) throw badRequest(`${name} không đúng định dạng YYYY-MM-DD`);
  return value;
}

function oneOf(value, allowed, name) {
  if (!allowed.includes(value)) throw badRequest(`${name} không hợp lệ (cho phép: ${allowed.join(', ')})`);
  return value;
}

/** Ngày hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD. */
function today() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Lỗi ràng buộc MySQL -> thông báo dễ hiểu. */
function translateDbError(err) {
  if (err.code === 'ER_DUP_ENTRY') return conflict('Dữ liệu bị trùng (mã, số CMND/CCCD, tên đăng nhập hoặc kỳ hóa đơn đã tồn tại)');
  if (err.code === 'ER_BAD_FIELD_ERROR' && /reporter_id|severity|reported_at|rejection_reason/.test(err.message)) return new AppError(503, 'Cơ sở dữ liệu chưa được nâng cấp. Hãy chạy migration maintenance 001.');
  if (err.code === 'ER_ROW_IS_REFERENCED_2') return conflict('Không thể xóa vì dữ liệu đang được sử dụng ở nơi khác');
  if (err.code === 'ER_NO_REFERENCED_ROW_2') return badRequest('Dữ liệu tham chiếu không tồn tại');
  if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') return badRequest('Dữ liệu vi phạm ràng buộc hợp lệ');
  return null;
}

module.exports = {
  AppError, badRequest, notFound, conflict, wrap,
  requireFields, toNumber, isDate, requireDate, oneOf, today, addDays, translateDbError,
};
