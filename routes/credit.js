const express = require('express');
const pool = require('../db/pool');
const { requireLogin, requireOwner } = require('../middleware/auth');

const router = express.Router();

const LATE_DAYS = 30;
const NEW_LIMIT = 500;

const ist = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayNum = ts => Date.parse(ist(ts)) / 86400000;
const round100 = n => Math.round(n / 100) * 100;

function analyse(customer, bills, payments) {
  const queue = bills.map(b => ({ at: b.created_at, left: Number(b.paid_credit) }));
  const total = queue.length;
  const settled = [];
  const payDays = [];
  let qi = 0;

  for (const p of payments) {
    payDays.push(Number(ist(p.created_at).slice(8, 10)));
    let money = Number(p.amount);
    while (money > 0.005 && qi < queue.length) {
      const b = queue[qi];
      const use = Math.min(money, b.left);
      b.left -= use;
      money -= use;
      if (b.left <= 0.005) {
        settled.push(Math.max(0, dayNum(p.created_at) - dayNum(b.at)));
        qi++;
      }
    }
  }

  const today = dayNum(new Date());
  const openAges = queue.slice(qi).map(b => today - dayNum(b.at));
  const lateCount = settled.filter(d => d > LATE_DAYS).length + openAges.filter(a => a > LATE_DAYS).length;
  const avgDays = settled.length ? settled.reduce((s, d) => s + d, 0) / settled.length : null;
  const oldest = openAges.length ? Math.max(...openAges) : 0;
  const avgBill = total ? bills.reduce((s, b) => s + Number(b.paid_credit), 0) / total : 0;
  const balance = Number(customer.balance) || 0;
  const latePct = total ? lateCount / total : 0;

  let score = null;
  let level = 'new';
  let limit = NEW_LIMIT;

  if (total > 0) {
    score = 100;
    score -= latePct * 50;
    if (avgDays !== null) score -= Math.min(30, Math.max(0, avgDays - 7));
    if (oldest > LATE_DAYS) score -= Math.min(20, (oldest - LATE_DAYS) / 3);
    score = Math.max(0, Math.min(100, Math.round(score)));
    level = score >= 70 ? 'green' : score >= 40 ? 'yellow' : 'red';
    if (level === 'green') limit = Math.max(1000, round100(avgBill * 4));
    else if (level === 'yellow') limit = Math.max(500, round100(avgBill * 2));
    else limit = Math.max(0, Math.round(balance));
  }

  let reminder = null;
  if (payDays.length >= 3) {
    const count = {};
    payDays.forEach(d => { count[d] = (count[d] || 0) + 1; });
    const common = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const day = Number(common);
    reminder = `Usually pays around day ${day} of the month. Send a reminder on day ${Math.max(1, day - 1)}.`;
  }

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    balance,
    credit_bills: total,
    avg_days_to_pay: avgDays === null ? null : Math.round(avgDays),
    late_percent: Math.round(latePct * 100),
    oldest_unpaid_days: Math.round(oldest),
    score,
    level,
    suggested_limit: limit,
    reminder
  };
}

router.get('/scores', requireOwner, async (req, res) => {
  try {
    const shopId = req.session.user.shop_id;
    const cs = await pool.query(
      `SELECT c.id, c.name, c.phone, c.balance FROM customers c
       WHERE c.shop_id=$1 AND (c.balance > 0 OR EXISTS
         (SELECT 1 FROM bills b WHERE b.customer_id=c.id AND b.paid_credit > 0))
       ORDER BY c.name`,
      [shopId]
    );
    const bs = await pool.query(
      `SELECT customer_id, paid_credit, created_at FROM bills
       WHERE shop_id=$1 AND paid_credit > 0 ORDER BY created_at`,
      [shopId]
    );
    const ps = await pool.query(
      'SELECT customer_id, amount, created_at FROM credit_payments WHERE shop_id=$1 ORDER BY created_at',
      [shopId]
    );
    const billMap = {};
    const payMap = {};
    bs.rows.forEach(b => { (billMap[b.customer_id] = billMap[b.customer_id] || []).push(b); });
    ps.rows.forEach(p => { (payMap[p.customer_id] = payMap[p.customer_id] || []).push(p); });
    const customers = cs.rows.map(c => analyse(c, billMap[c.id] || [], payMap[c.id] || []));
    res.json({ customers });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

router.get('/check', requireLogin, async (req, res) => {
  try {
    const phone = String(req.query.phone || '').trim();
    const amount = Number(req.query.amount) || 0;
    if (!phone || amount <= 0) return res.json({ over: false });
    const shopId = req.session.user.shop_id;
    const cr = await pool.query(
      'SELECT id, name, phone, balance FROM customers WHERE shop_id=$1 AND phone=$2',
      [shopId, phone]
    );
    if (!cr.rowCount) return res.json({ over: false });
    const c = cr.rows[0];
    const bs = await pool.query(
      'SELECT paid_credit, created_at FROM bills WHERE shop_id=$1 AND customer_id=$2 AND paid_credit > 0 ORDER BY created_at',
      [shopId, c.id]
    );
    const ps = await pool.query(
      'SELECT amount, created_at FROM credit_payments WHERE shop_id=$1 AND customer_id=$2 ORDER BY created_at',
      [shopId, c.id]
    );
    const a = analyse(c, bs.rows, ps.rows);
    const over = a.balance + amount > a.suggested_limit;
    if (req.session.user.role === 'owner') {
      return res.json({ over, level: a.level, limit: a.suggested_limit, balance: a.balance });
    }
    res.json({ over });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;