const express = require('express');
const crypto = require('crypto');
const pool = require('../db/pool');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();
const r2 = n => Math.round(n * 100) / 100;

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

router.post('/', requireLogin, async (req, res) => {
  const { items, customer_name, customer_phone } = req.body;
  const cash = Number(req.body.cash) || 0;
  const upi = Number(req.body.upi) || 0;
  const credit = Number(req.body.credit) || 0;
  const user = req.session.user;

  const client = await pool.connect();
  try {
    if (!Array.isArray(items) || !items.length) fail(400, 'Cart is empty');
    if (cash < 0 || upi < 0 || credit < 0) fail(400, 'Invalid payment amount');

    await client.query('BEGIN');
    const shopRes = await client.query('SELECT use_gst, use_credit FROM shops WHERE id=$1', [user.shop_id]);
    const shop = shopRes.rows[0];

    let subtotal = 0;
    let gstTotal = 0;
    const lines = [];
    for (const it of items) {
      const qty = Number(it.qty);
      if (!(qty > 0)) fail(400, 'Quantity must be more than 0');
      const pr = await client.query(
                `SELECT *, ROUND(CASE WHEN rescue_discount_percent > 0 AND rescue_discount_until >= CURRENT_DATE
                THEN sell_price * (100 - rescue_discount_percent) / 100
                ELSE sell_price END, 2) AS bill_price, (expiry_date IS NOT NULL AND expiry_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date) AS is_expired
         FROM products WHERE id=$1 AND shop_id=$2 FOR UPDATE`,
        [it.product_id, user.shop_id]
      );
      const p = pr.rows[0];
      if (!p) fail(400, 'A product in the cart no longer exists');
      if (p.is_expired) fail(400, p.name + ' is EXPIRED and cannot be sold. Remove it from the cart.');
      if (qty > Number(p.stock)) fail(400, `Not enough stock for ${p.name} (only ${p.stock} left)`);
            const price = Number(p.bill_price);
      const gstPct = shop.use_gst ? Number(p.gst_percent) : 0;
      const lineAmt = price * qty;
      subtotal += lineAmt;
      gstTotal += (lineAmt * gstPct) / 100;
      lines.push({ p, qty, price, gstPct });
    }
    subtotal = r2(subtotal);
    gstTotal = r2(gstTotal);
    const total = r2(subtotal + gstTotal);

    if (r2(cash + upi + credit) !== total) {
      fail(400, `Payments (${r2(cash + upi + credit)}) must equal the total (${total})`);
    }
    if (credit > 0 && !shop.use_credit) fail(400, 'Credit sales are turned off in Settings');

    const phone = (customer_phone || '').trim();
    const cname = (customer_name || '').trim();
    if (credit > 0 && (!phone || !cname)) fail(400, 'Customer name and phone are required for credit');

    let customerId = null;
    if (phone) {
      const c = await client.query('SELECT id FROM customers WHERE shop_id=$1 AND phone=$2', [user.shop_id, phone]);
      if (c.rowCount) {
        customerId = c.rows[0].id;
      } else {
        const ins = await client.query(
          'INSERT INTO customers (shop_id, name, phone) VALUES ($1,$2,$3) RETURNING id',
          [user.shop_id, cname || phone, phone]
        );
        customerId = ins.rows[0].id;
      }
    }

    const token = crypto.randomBytes(16).toString('hex');
    const b = await client.query(
      `INSERT INTO bills (shop_id, customer_id, cashier_id, public_token, subtotal, gst_total, total, paid_cash, paid_upi, paid_credit)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [user.shop_id, customerId, user.id, token, subtotal, gstTotal, total, cash, upi, credit]
    );
    const billId = b.rows[0].id;

    for (const l of lines) {
      await client.query(
        `INSERT INTO bill_items (bill_id, product_id, name, qty, price, cost_price, gst_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [billId, l.p.id, l.p.name, l.qty, l.price, l.p.cost_price, l.gstPct]
      );
      await client.query('UPDATE products SET stock = stock - $1 WHERE id=$2', [l.qty, l.p.id]);
    }

    if (credit > 0) {
      await client.query('UPDATE customers SET balance = balance + $1 WHERE id=$2', [credit, customerId]);
    }

    await client.query('COMMIT');
    res.json({ bill_id: billId, public_token: token, total });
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
