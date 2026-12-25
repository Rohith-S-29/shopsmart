const express = require('express');
const pool = require('../db/pool');

const router = express.Router();

router.get('/:token', async (req, res) => {
  try {
    if (!/^[a-f0-9]{32}$/.test(req.params.token)) return res.status(404).json({ error: 'Invoice not found' });
    const b = await pool.query(
      `SELECT b.id, b.subtotal, b.gst_total, b.total, b.paid_cash, b.paid_upi, b.paid_credit, b.created_at,
              s.name AS shop_name, s.phone AS shop_phone, s.address AS shop_address, s.gstin AS shop_gstin,
              c.name AS customer_name
       FROM bills b
       JOIN shops s ON s.id = b.shop_id
       LEFT JOIN customers c ON c.id = b.customer_id
       WHERE b.public_token = $1`,
      [req.params.token]
    );
    if (!b.rowCount) return res.status(404).json({ error: 'Invoice not found' });
    const items = await pool.query(
      'SELECT name, qty, price, gst_percent FROM bill_items WHERE bill_id=$1 ORDER BY id',
      [b.rows[0].id]
    );
    res.json({ bill: b.rows[0], items: items.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;