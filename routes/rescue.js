require('pg').types.setTypeParser(1082, v => v);
const express = require('express');
const pool = require('../db/pool');
const { requireLogin, requireOwner } = require('../middleware/auth');

const router = express.Router();

function suggestPercent(daysLeft) {
  if (daysLeft <= 3) return 40;
  if (daysLeft <= 7) return 30;
  if (daysLeft <= 14) return 20;
  return 10;
}

router.get('/', requireLogin, async (req, res) => {
  try {
    let days = parseInt(req.query.days, 10);
    if (!days || days < 1 || days > 90) days = 14;
    const r = await pool.query(
      `SELECT id, name, batch_no, location, unit, stock, cost_price, sell_price,
              expiry_date, rescue_discount_percent, rescue_discount_until,
              (expiry_date - CURRENT_DATE) AS days_left
       FROM products
       WHERE shop_id=$1 AND stock > 0 AND expiry_date IS NOT NULL
         AND expiry_date <= CURRENT_DATE + $2::int
       ORDER BY expiry_date`,
      [req.session.user.shop_id, days]
    );
    const isOwner = req.session.user.role === 'owner';
    const items = r.rows.map(p => {
      const daysLeft = Number(p.days_left);
      const pct = suggestPercent(daysLeft);
      const item = {
        id: p.id,
        name: p.name,
        batch_no: p.batch_no,
        location: p.location,
        unit: p.unit,
        stock: Number(p.stock),
        sell_price: Number(p.sell_price),
        expiry_date: p.expiry_date,
        days_left: daysLeft,
        expired: daysLeft <= 0,
        suggested_percent: pct,
        suggested_price: Math.round(Number(p.sell_price) * (100 - pct)) / 100,
        rescue_discount_percent: Number(p.rescue_discount_percent) || 0,
        rescue_discount_until: p.rescue_discount_until
      };
      if (isOwner) item.cost_price = Number(p.cost_price);
      return item;
    });
    res.json({ items });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/discount', requireOwner, async (req, res) => {
  const id = parseInt(req.body.product_id, 10);
  const percent = Number(req.body.percent);
  const days = parseInt(req.body.days, 10) || 7;
  if (!id) return res.status(400).json({ error: 'Product is required' });
  if (!(percent >= 0 && percent <= 90)) return res.status(400).json({ error: 'Discount must be between 0 and 90' });
  if (days < 1 || days > 60) return res.status(400).json({ error: 'Days must be between 1 and 60' });
  try {
    const r = percent === 0
      ? await pool.query(
          `UPDATE products SET rescue_discount_percent=0, rescue_discount_until=NULL
           WHERE id=$1 AND shop_id=$2 RETURNING id`,
          [id, req.session.user.shop_id])
      : await pool.query(
          `UPDATE products SET rescue_discount_percent=$1, rescue_discount_until=CURRENT_DATE + $2::int
           WHERE id=$3 AND shop_id=$4 RETURNING id`,
          [percent, days, id, req.session.user.shop_id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Product not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/donate', requireOwner, async (req, res) => {
  const id = parseInt(req.body.product_id, 10);
  const qty = Number(req.body.qty);
  const recipient = String(req.body.recipient || '').trim().slice(0, 100) || null;
  const note = String(req.body.note || '').trim().slice(0, 200) || null;
  if (!id) return res.status(400).json({ error: 'Product is required' });
  if (!(qty > 0)) return res.status(400).json({ error: 'Quantity must be more than 0' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pr = await client.query(
      'SELECT * FROM products WHERE id=$1 AND shop_id=$2 FOR UPDATE',
      [id, req.session.user.shop_id]
    );
    if (!pr.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Product not found' });
    }
    const p = pr.rows[0];
    if (qty > Number(p.stock)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Not enough stock. Available: ' + p.stock });
    }
    await client.query('UPDATE products SET stock = stock - $1 WHERE id=$2', [qty, id]);
    await client.query(
      `INSERT INTO donations (shop_id, product_id, product_name, batch_no, qty, unit, cost_value, expiry_date, recipient, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [req.session.user.shop_id, id, p.name, p.batch_no, qty, p.unit,
       qty * Number(p.cost_price || 0), p.expiry_date, recipient, note]
    );
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

router.get('/donations', requireOwner, async (req, res) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null;
    const r = await pool.query(
      `SELECT id, product_name, batch_no, qty, unit, cost_value, expiry_date,
              recipient, note, donated_at
       FROM donations
       WHERE shop_id=$1
         AND ($2::text IS NULL OR to_char(donated_at, 'YYYY-MM') = $2)
       ORDER BY donated_at DESC LIMIT 500`,
      [req.session.user.shop_id, month]
    );
    const total = r.rows.reduce((s, d) => s + Number(d.cost_value), 0);
    res.json({ donations: r.rows, total_value: Math.round(total * 100) / 100, count: r.rowCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/move', requireOwner, async (req, res) => {
  const id = parseInt(req.body.product_id, 10);
  const location = String(req.body.location || '').trim().slice(0, 40) || null;
  if (!id) return res.status(400).json({ error: 'Product is required' });
  try {
    const r = await pool.query('UPDATE products SET location=$1 WHERE id=$2 AND shop_id=$3 RETURNING id', [location, id, req.session.user.shop_id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Product not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/writeoff', requireOwner, async (req, res) => {
  const id = parseInt(req.body.product_id, 10);
  const qty = Number(req.body.qty);
  const reason = String(req.body.reason || 'Expired').trim().slice(0, 100);
  if (!id) return res.status(400).json({ error: 'Product is required' });
  if (!(qty > 0)) return res.status(400).json({ error: 'Quantity must be more than 0' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pr = await client.query(
      'SELECT * FROM products WHERE id=$1 AND shop_id=$2 FOR UPDATE',
      [id, req.session.user.shop_id]
    );
    if (!pr.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Product not found' });
    }
    const p = pr.rows[0];
    if (qty > Number(p.stock)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Not enough stock. Available: ' + p.stock });
    }
    await client.query('UPDATE products SET stock = stock - $1 WHERE id=$2', [qty, id]);
    await client.query(
      `INSERT INTO write_offs (shop_id, product_id, product_name, batch_no, qty, unit, cost_value, expiry_date, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [req.session.user.shop_id, id, p.name, p.batch_no, qty, p.unit,
       qty * Number(p.cost_price || 0), p.expiry_date, reason]
    );
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

module.exports = router;

