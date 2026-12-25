const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/pool');
const { requireLogin, requireOwner } = require('../middleware/auth');

const router = express.Router();

router.post('/register', async (req, res) => {
  const { shopName, name, email, password } = req.body;
  if (!shopName || !name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: 'Fill all fields. Password needs 6+ characters.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exists = await client.query('SELECT 1 FROM users WHERE email=$1', [email.toLowerCase()]);
    if (exists.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Email already registered' });
    }
    const shop = await client.query('INSERT INTO shops (name) VALUES ($1) RETURNING id', [shopName]);
    const hash = await bcrypt.hash(password, 10);
    const u = await client.query(
      `INSERT INTO users (shop_id, name, email, password_hash, role)
       VALUES ($1,$2,$3,$4,'owner') RETURNING id, shop_id, name, role`,
      [shop.rows[0].id, name, email.toLowerCase(), hash]
    );
    await client.query('COMMIT');
    req.session.user = { id: u.rows[0].id, shop_id: u.rows[0].shop_id, name: u.rows[0].name, role: 'owner' };
    res.json({ user: req.session.user });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const r = await pool.query('SELECT * FROM users WHERE email=$1', [(email || '').toLowerCase()]);
    const u = r.rows[0];
    if (!u || !(await bcrypt.compare(password || '', u.password_hash))) {
      return res.status(401).json({ error: 'Wrong email or password' });
    }
    req.session.user = { id: u.id, shop_id: u.shop_id, name: u.name, role: u.role };
    res.json({ user: req.session.user });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/me', requireLogin, async (req, res) => {
  const s = await pool.query(
    'SELECT name, upi_id, use_expiry, use_gst, use_credit FROM shops WHERE id=$1',
    [req.session.user.shop_id]
  );
  res.json({ user: req.session.user, shop: s.rows[0] });
});

router.post('/cashiers', requireOwner, async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: 'Fill all fields. Password needs 6+ characters.' });
  }
  try {
    const exists = await pool.query('SELECT 1 FROM users WHERE email=$1', [email.toLowerCase()]);
    if (exists.rowCount) return res.status(400).json({ error: 'Email already registered' });
    const hash = await bcrypt.hash(password, 10);
    await pool.query(
      `INSERT INTO users (shop_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,'cashier')`,
      [req.session.user.shop_id, name, email.toLowerCase(), hash]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;