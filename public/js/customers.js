const express = require('express');
const pool = require('../db/pool');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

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

module.exports = router;