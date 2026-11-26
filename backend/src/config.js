// Đọc cấu hình từ biến môi trường (file .env khi chạy local, Environment khi deploy Render)
const env = process.env;

const config = {
  port: Number(env.PORT) || 3000,
  db: {
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT) || 3306,
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'phongtro_db',
    ssl: env.DB_SSL === 'true',
  },
  tokenSecret: env.TOKEN_SECRET || 'dev-secret',
  tokenTtlHours: 8,
  maintenanceApprovalLimit: Number(env.MAINTENANCE_APPROVAL_LIMIT) || 1000000,
};

if (!env.TOKEN_SECRET) {
  console.warn('[config] TOKEN_SECRET chưa được đặt - chỉ dùng cho môi trường phát triển.');
}

module.exports = config;
