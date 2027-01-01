require('pg').types.setTypeParser(1082, v => v);
const express = require('express');
const pool = require('../db/pool');
const { requireLogin, requireOwner } = require('../middleware/auth');

const router = express.Router();

function hideCost(req, rows) {
  if (req.session.user.role === 'owner') return rows;
  return rows.map(({ cost_price, ...rest }) => rest);
}

function clean(b) {
  return {
    name: String(b.name || '').trim(),
    barcode: b.barcode ? String(b.barcode).trim() : null,
    unit: b.unit || 'pcs',
    cost_price: Number(b.cost_price) || 0,
    sell_price: Number(b.sell_price) || 0,
    gst_percent: Number(b.gst_percent) || 0,
    stock: Number(b.stock) || 0,
    low_stock_level: b.low_stock_level === '' || b.low_stock_level == null ? 5 : Number(b.low_stock_level),
    batch_no: b.batch_no || null,
    expiry_date: b.expiry_date || null,
    location: b.location ? String(b.location).trim().slice(0, 40) : null
  };
}

router.get('/', requireLogin, async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const r = await pool.query(
            `SELECT *, ROUND(CASE WHEN rescue_discount_percent > 0 AND rescue_discount_until >= CURRENT_DATE
                THEN sell_price * (100 - rescue_discount_percent) / 100
                ELSE sell_price END, 2) AS bill_price FROM products
       WHERE shop_id=$1 AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR barcode LIKE '%' || $2 || '%' OR location ILIKE '%' || $2 || '%')
       ORDER BY name LIMIT 200`,
      [req.session.user.shop_id, q]
    );
    res.json({ products: hideCost(req, r.rows) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/barcode/:code', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT *, ROUND(CASE WHEN rescue_discount_percent > 0 AND rescue_discount_until >= CURRENT_DATE
                THEN sell_price * (100 - rescue_discount_percent) / 100
                ELSE sell_price END, 2) AS bill_price FROM products WHERE shop_id=$1 AND barcode=$2 LIMIT 1`,
      [req.session.user.shop_id, req.params.code]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Product not found' });
    res.json({ product: hideCost(req, r.rows)[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/alerts', requireLogin, async (req, res) => {
  try {
    const low = await pool.query(
      'SELECT id, name, stock, low_stock_level FROM products WHERE shop_id=$1 AND stock <= low_stock_level ORDER BY stock',
      [req.session.user.shop_id]
    );
    const expiring = await pool.query(
      `SELECT id, name, stock, expiry_date FROM products
       WHERE shop_id=$1 AND expiry_date IS NOT NULL AND expiry_date <= CURRENT_DATE + 30
       ORDER BY expiry_date`,
      [req.session.user.shop_id]
    );
    res.json({ low_stock: low.rows, expiring: expiring.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/', requireOwner, async (req, res) => {
  const p = clean(req.body);
  if (!p.name) return res.status(400).json({ error: 'Product name is required' });
  try {
    const r = await pool.query(
      `INSERT INTO products (shop_id, name, barcode, unit, cost_price, sell_price, gst_percent, stock, low_stock_level, batch_no, expiry_date, location)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [req.session.user.shop_id, p.name, p.barcode, p.unit, p.cost_price, p.sell_price, p.gst_percent, p.stock, p.low_stock_level, p.batch_no, p.expiry_date, p.location]
    );
    res.json({ product: r.rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/:id', requireOwner, async (req, res) => {
  const p = clean(req.body);
  if (!p.name) return res.status(400).json({ error: 'Product name is required' });
  try {
    const r = await pool.query(
      `UPDATE products SET name=$1, barcode=$2, unit=$3, cost_price=$4, sell_price=$5, gst_percent=$6,
         stock=$7, low_stock_level=$8, batch_no=$9, expiry_date=$10, location=$13
       WHERE id=$11 AND shop_id=$12 RETURNING *`,
      [p.name, p.barcode, p.unit, p.cost_price, p.sell_price, p.gst_percent, p.stock, p.low_stock_level, p.batch_no, p.expiry_date, req.params.id, req.session.user.shop_id, p.location]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Product not found' });
    res.json({ product: r.rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/:id', requireOwner, async (req, res) => {
  try {
    await pool.query('DELETE FROM products WHERE id=$1 AND shop_id=$2', [req.params.id, req.session.user.shop_id]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/import', requireOwner, async (req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!rows.length) return res.status(400).json({ error: 'No rows to import' });
  if (rows.length > 2000) return res.status(400).json({ error: 'Maximum 2000 rows at a time' });
  const client = await pool.connect();
  let added = 0;
  try {
    await client.query('BEGIN');
    for (const row of rows) {
      const p = clean(row);
      if (!p.name) continue;
      await client.query(
        `INSERT INTO products (shop_id, name, barcode, unit, cost_price, sell_price, gst_percent, stock, low_stock_level, batch_no, expiry_date, location)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [req.session.user.shop_id, p.name, p.barcode, p.unit, p.cost_price, p.sell_price, p.gst_percent, p.stock, p.low_stock_level, p.batch_no, p.expiry_date, p.location]
      );
      added++;
    }
    await client.query('COMMIT');
    res.json({ added });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Import failed. Check your CSV values.' });
  } finally {
    client.release();
  }
});

module.exports = router;
