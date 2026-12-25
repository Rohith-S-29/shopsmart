const express = require('express');
const pool = require('../db/pool');
const { requireLogin, requireOwner } = require('../middleware/auth');
const QRCode = require('qrcode');

const router = express.Router();

router.get('/', requireLogin, async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT name, phone, address, gstin, upi_id, use_expiry, use_gst, use_credit FROM shops WHERE id=$1',
      [req.session.user.shop_id]
    );
    res.json({ shop: r.rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/', requireOwner, async (req, res) => {
  const b = req.body;
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Shop name is required' });
  try {
    await pool.query(
      `UPDATE shops SET name=$1, phone=$2, address=$3, gstin=$4, upi_id=$5,
         use_expiry=$6, use_gst=$7, use_credit=$8 WHERE id=$9`,
      [String(b.name).trim(), b.phone || null, b.address || null, b.gstin || null, b.upi_id || null,
       !!b.use_expiry, !!b.use_gst, !!b.use_credit, req.session.user.shop_id]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});
router.get('/upi-qr', requireLogin, async (req, res) => {
  try {
    const amount = Number(req.query.amount);
    if (!(amount > 0)) return res.status(400).json({ error: 'Invalid amount' });
    const r = await pool.query('SELECT name, upi_id FROM shops WHERE id=$1', [req.session.user.shop_id]);
    const shop = r.rows[0];
    if (!shop.upi_id) return res.status(400).json({ error: 'Add your UPI ID in Settings first' });
    const link = `upi://pay?pa=${encodeURIComponent(shop.upi_id)}&pn=${encodeURIComponent(shop.name)}&am=${amount.toFixed(2)}&cu=INR`;
    const qr = await QRCode.toDataURL(link, { width: 260, margin: 1 });
    res.json({ qr });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});
module.exports = router;