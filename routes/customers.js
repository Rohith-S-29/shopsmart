const express = require('express');
const pool = require('../db/pool');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

router.get('/', requireLogin, async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const r = await pool.query(
      `SELECT id, name, phone, balance FROM customers
       WHERE shop_id=$1 AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR phone LIKE '%' || $2 || '%')
       ORDER BY name LIMIT 20`,
      [req.session.user.shop_id, q]
    );
    res.json({ customers: r.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/list', requireLogin, async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const dueOnly = req.query.due === '1';
    const r = await pool.query(
      `SELECT id, name, phone, balance FROM customers
       WHERE shop_id=$1
         AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR phone LIKE '%' || $2 || '%')
         AND ($3 = false OR balance > 0)
       ORDER BY balance DESC, name LIMIT 500`,
      [req.session.user.shop_id, q, dueOnly]
    );
    res.json({ customers: r.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/', requireLogin, async (req, res) => {
  const name = (req.body.name || '').trim();
  const phone = (req.body.phone || '').trim();
  if (!name || !phone) return res.status(400).json({ error: 'Name and phone are required' });
  try {
    const exists = await pool.query('SELECT 1 FROM customers WHERE shop_id=$1 AND phone=$2', [req.session.user.shop_id, phone]);
    if (exists.rowCount) return res.status(400).json({ error: 'A customer with this phone already exists' });
    await pool.query('INSERT INTO customers (shop_id, name, phone) VALUES ($1,$2,$3)', [req.session.user.shop_id, name, phone]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/:id/ledger', requireLogin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer' });
    const shopId = req.session.user.shop_id;
    const c = await pool.query('SELECT id, name, phone, balance FROM customers WHERE id=$1 AND shop_id=$2', [id, shopId]);
    if (!c.rowCount) return res.status(404).json({ error: 'Customer not found' });
    const bills = await pool.query(
      `SELECT id, created_at, paid_credit, total FROM bills
       WHERE customer_id=$1 AND shop_id=$2 AND paid_credit > 0 ORDER BY created_at DESC LIMIT 100`,
      [id, shopId]
    );
    const pays = await pool.query(
      `SELECT id, amount, mode AS method, created_at FROM credit_payments
       WHERE customer_id=$1 AND shop_id=$2 ORDER BY created_at DESC LIMIT 100`,
      [id, shopId]
    );
    res.json({ customer: c.rows[0], bills: bills.rows, payments: pays.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/:id/payments', requireLogin, async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const amount = Math.round(Number(req.body.amount) * 100) / 100;
    const method = req.body.method === 'upi' ? 'upi' : 'cash';
    if (!Number.isInteger(id)) fail(400, 'Invalid customer');
    if (!(amount > 0)) fail(400, 'Enter an amount more than 0');

    await client.query('BEGIN');
    const c = await client.query(
      'SELECT id, balance FROM customers WHERE id=$1 AND shop_id=$2 FOR UPDATE',
      [id, req.session.user.shop_id]
    );
    if (!c.rowCount) fail(404, 'Customer not found');
    if (amount > Number(c.rows[0].balance)) fail(400, `Amount is more than the balance due (${c.rows[0].balance})`);

    await client.query(
      'INSERT INTO credit_payments (shop_id, customer_id, amount, mode) VALUES ($1,$2,$3,$4)',
      [req.session.user.shop_id, id, amount, method]
    );
    await client.query('UPDATE customers SET balance = balance - $1 WHERE id=$2', [amount, id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

module.exports = router;