const mysql = require('mysql2/promise');
const config = require('./config');

function connectionOptions(extra = {}) {
  const { host, port, user, password, database, ssl } = config.db;
  return {
    host, port, user, password, database,
    // TiDB Cloud yêu cầu TLS; MySQL local thì không cần
    ssl: ssl ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
    dateStrings: true,          // trả DATE/DATETIME dạng chuỗi, tránh lệch múi giờ
    decimalNumbers: true,       // DECIMAL trả về kiểu number
    timezone: '+07:00',
    ...extra,
  };
}

const pool = mysql.createPool(connectionOptions({ waitForConnections: true, connectionLimit: 10 }));

// Máy chủ TiDB Cloud chạy giờ UTC: đặt giờ Việt Nam cho mỗi kết nối để NOW(), CURDATE() đúng
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+07:00'"));

/** Chạy một câu SQL, trả về rows (SELECT) hoặc result (INSERT/UPDATE). */
async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

/** Chạy nhiều câu SQL trong một transaction. fn nhận vào connection. */
async function transaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, query, queryOne, transaction, connectionOptions };
