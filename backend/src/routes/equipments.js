// Kho thiết bị
const router = require('express').Router();
const { query, queryOne } = require('../db');
const { wrap, requireFields, toNumber, badRequest, notFound } = require('../utils/http');

router.get('/', wrap(async (req, res) => {
  res.json(await query(
    `SELECT e.*,
            COALESCE(SUM(re.quantity), 0) AS in_rooms,
            COALESCE(SUM(CASE WHEN re.condition = 'BROKEN' THEN re.quantity END), 0) AS broken
       FROM equipments e LEFT JOIN room_equipments re ON re.equipment_id = e.id
      GROUP BY e.id ORDER BY e.name`,
  ));
}));

router.post('/', wrap(async (req, res) => {
  requireFields(req.body, ['name']);
  const r = await query(
    'INSERT INTO equipments (name, unit, stock_quantity) VALUES (?, ?, ?)',
    [req.body.name.trim(), req.body.unit || 'cái', toNumber(req.body.stock_quantity ?? 0, 'Số lượng', { integer: true })],
  );
  res.status(201).json(await queryOne('SELECT * FROM equipments WHERE id = ?', [r.insertId]));
}));

router.put('/:id', wrap(async (req, res) => {
  requireFields(req.body, ['name']);
  const r = await query('UPDATE equipments SET name = ?, unit = ? WHERE id = ?', [req.body.name.trim(), req.body.unit || 'cái', req.params.id]);
  if (!r.affectedRows) throw notFound();
  res.json(await queryOne('SELECT * FROM equipments WHERE id = ?', [req.params.id]));
}));

// PATCH /api/equipments/:id/stock { delta } - nhập (+) hoặc xuất hủy (-) kho
router.patch('/:id/stock', wrap(async (req, res) => {
  const delta = toNumber(req.body.delta, 'Số lượng', { min: null, integer: true });
  if (delta === 0) throw badRequest('Số lượng thay đổi phải khác 0');
  const r = await query(
    'UPDATE equipments SET stock_quantity = stock_quantity + ? WHERE id = ? AND stock_quantity + ? >= 0',
    [delta, req.params.id, delta],
  );
  if (!r.affectedRows) throw badRequest('Không tìm thấy thiết bị hoặc số lượng tồn kho không đủ');
  res.json(await queryOne('SELECT * FROM equipments WHERE id = ?', [req.params.id]));
}));

module.exports = router;
