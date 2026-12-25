const express = require('express');
const router = express.Router();
const pool = require('../db/pool');
const { requireLogin } = require('../middleware/auth');

const CATEGORIES = ['general', 'bug', 'idea', 'billing', 'other'];

router.post('/', requireLogin, async (req, res) => {
  try {
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'general';
    const message = String(req.body.message || '').trim();
    let rating = parseInt(req.body.rating, 10);
    if (!(rating >= 1 && rating <= 5)) rating = null;

    if (message.length < 3 || message.length > 2000) {
      return res.status(400).json({ error: 'Message must be 3 to 2000 characters.' });
    }

    await pool.query(
      'INSERT INTO feedback (shop_id, user_id, category, rating, message) VALUES ($1,$2,$3,$4,$5)',
      [req.session.user.shop_id, req.session.user.id, category, rating, message]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;