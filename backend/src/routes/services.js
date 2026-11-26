// Danh mục dịch vụ và bảng giá - Chủ trọ quy định, nhân viên chỉ xem
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, requireFields, toNumber, oneOf, notFound } = require('../utils/http');
const { ownerOnly } = require('../middleware/auth');

router.get('/', wrap(async (req, res) => {
  res.json(await query('SELECT * FROM services ORDER BY type DESC, id'));
}));

function fields(b) {
  requireFields(b, ['name', 'unit', 'unit_price', 'type']);
  return [
    b.name.trim(), b.unit.trim(), toNumber(b.unit_price, 'Đơn giá'),
    oneOf(b.type, ['METERED', 'FIXED'], 'Loại dịch vụ'),
    oneOf(b.status || 'ACTIVE', ['ACTIVE', 'INACTIVE'], 'Trạng thái'),
  ];
}

router.post('/', ownerOnly, wrap(async (req, res) => {
  const r = await query('INSERT INTO services (name, unit, unit_price, type, status) VALUES (?, ?, ?, ?, ?)', fields(req.body));
  res.status(201).json(await queryOne('SELECT * FROM services WHERE id = ?', [r.insertId]));
}));

// Đổi giá không ảnh hưởng hóa đơn cũ vì invoice_details lưu đơn giá tại thời điểm lập
router.put('/:id', ownerOnly, wrap(async (req, res) => {
  const r = await query('UPDATE services SET name = ?, unit = ?, unit_price = ?, type = ?, status = ? WHERE id = ?', [...fields(req.body), req.params.id]);
  if (!r.affectedRows) throw notFound();
  res.json(await queryOne('SELECT * FROM services WHERE id = ?', [req.params.id]));
}));

module.exports = router;
