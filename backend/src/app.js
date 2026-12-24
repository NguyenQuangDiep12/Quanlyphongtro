const path = require('path');
const express = require('express');
const { authenticate } = require('./middleware/auth');
const { translateDbError } = require('./utils/http');
const { query } = require('./db');
const fs = require('fs');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yaml');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.disable('x-powered-by');

// Cho phép frontend chạy ở domain khác gọi API (khi tách frontend ra host riêng)
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Kiểm tra sống (Render health check)
app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    res.status(503).json({ status: 'error', db: err.message });
  }
});

const openapi = YAML.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'openapi.yaml'), 'utf8'));
app.get('/api-docs.json', (req, res) => res.json(openapi));
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openapi, {
  swaggerOptions: { persistAuthorization: true },
}));

app.use('/api/auth', require('./routes/auth'));

// Các API dưới đây yêu cầu đăng nhập
app.use('/api', authenticate);
app.use('/api/users', require('./routes/users'));
app.use('/api/rooms', require('./routes/rooms'));
app.use('/api/equipments', require('./routes/equipments'));
app.use('/api/maintenance', require('./routes/maintenance'));
app.use('/api/tenants', require('./routes/tenants'));
app.use('/api/services', require('./routes/services'));
app.use('/api/registrations', require('./routes/registrations'));
app.use('/api/contracts', require('./routes/contracts'));
app.use('/api/invoices', require('./routes/invoices'));
app.use('/api/terminations', require('./routes/terminations'));
app.use('/api/reports', require('./routes/reports'));

app.use('/api', (req, res) => res.status(404).json({ error: 'API không tồn tại' }));

// Phục vụ frontend tĩnh (thư mục ../frontend)
app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));

// Xử lý lỗi tập trung -> luôn trả JSON
app.use((err, req, res, next) => {
  const mapped = err.status ? err : translateDbError(err);
  if (mapped) return res.status(mapped.status).json({ error: mapped.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dữ liệu JSON không hợp lệ' });
  console.error(err);
  res.status(500).json({ error: 'Lỗi máy chủ, vui lòng thử lại sau' });
});

module.exports = app;
