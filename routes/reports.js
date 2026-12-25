const express = require('express');
const pool = require('../db/pool');
const { requireOwner } = require('../middleware/auth');

const router = express.Router();
const TZ = 'Asia/Kolkata';

router.get('/dashboard', requireOwner, async (req, res) => {
  try {
    const shopId = req.session.user.shop_id;
    const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    const inRange = `(b.created_at AT TIME ZONE '${TZ}')::date >= (NOW() AT TIME ZONE '${TZ}')::date - ($2::int - 1)`;

    const totals = await pool.query(
      `SELECT COUNT(*)::int AS bills,
              COALESCE(SUM(b.total),0) AS sales,
              COALESCE(SUM(b.paid_cash),0) AS cash,
              COALESCE(SUM(b.paid_upi),0) AS upi,
              COALESCE(SUM(b.paid_credit),0) AS credit
       FROM bills b WHERE b.shop_id=$1 AND ${inRange}`,
      [shopId, days]
    );

    const profit = await pool.query(
      `SELECT COALESCE(SUM((i.price - i.cost_price) * i.qty),0) AS profit
       FROM bill_items i JOIN bills b ON b.id = i.bill_id
       WHERE b.shop_id=$1 AND ${inRange}`,
      [shopId, days]
    );

    const daily = await pool.query(
      `WITH d AS (
         SELECT generate_series(
           (NOW() AT TIME ZONE '${TZ}')::date - ($2::int - 1),
           (NOW() AT TIME ZONE '${TZ}')::date,
           interval '1 day')::date AS day
       )
       SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
              COALESCE(SUM(b.total),0) AS sales,
              COUNT(b.id)::int AS bills
       FROM d LEFT JOIN bills b
         ON b.shop_id=$1 AND (b.created_at AT TIME ZONE '${TZ}')::date = d.day
       GROUP BY d.day ORDER BY d.day`,
      [shopId, days]
    );

    const top = await pool.query(
      `SELECT i.name, SUM(i.qty) AS qty, SUM(i.price * i.qty) AS amount
       FROM bill_items i JOIN bills b ON b.id = i.bill_id
       WHERE b.shop_id=$1 AND ${inRange}
       GROUP BY i.name ORDER BY amount DESC LIMIT 5`,
      [shopId, days]
    );

    const due = await pool.query('SELECT COALESCE(SUM(balance),0) AS due FROM customers WHERE shop_id=$1', [shopId]);
    const low = await pool.query(
      'SELECT COUNT(*)::int AS n FROM products WHERE shop_id=$1 AND stock <= low_stock_level',
      [shopId]
    );

    res.json({
      days,
      totals: totals.rows[0],
      profit: profit.rows[0].profit,
      daily: daily.rows,
      top: top.rows,
      credit_due: due.rows[0].due,
      low_stock: low.rows[0].n
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});
function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function safeText(v) {
  const s = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function sendCsv(res, filename, header, rows) {
  const lines = [header.join(','), ...rows.map(r => r.map(csvCell).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('\ufeff' + lines.join('\r\n'));
}

function dateRange(req) {
  const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  return [ok(req.query.from) ? req.query.from : '1970-01-01', ok(req.query.to) ? req.query.to : '2999-12-31'];
}

const DAY = `(b.created_at AT TIME ZONE '${TZ}')::date`;
const STAMP = `to_char(b.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI')`;

router.get('/sales.csv', requireOwner, async (req, res) => {
  try {
    const [from, to] = dateRange(req);
    const r = await pool.query(
      `SELECT b.id, ${STAMP} AS at, c.name AS customer, b.subtotal, b.gst_total, b.total,
              b.paid_cash, b.paid_upi, b.paid_credit
       FROM bills b LEFT JOIN customers c ON c.id = b.customer_id
       WHERE b.shop_id=$1 AND ${DAY} BETWEEN $2 AND $3 ORDER BY b.id`,
      [req.session.user.shop_id, from, to]
    );
    sendCsv(res, 'sales.csv',
      ['bill_no', 'date_time', 'customer', 'subtotal', 'gst', 'total', 'cash', 'upi', 'credit'],
      r.rows.map(x => [x.id, x.at, safeText(x.customer), x.subtotal, x.gst_total, x.total, x.paid_cash, x.paid_upi, x.paid_credit]));
  } catch (e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});

router.get('/sale-items.csv', requireOwner, async (req, res) => {
  try {
    const [from, to] = dateRange(req);
    const r = await pool.query(
      `SELECT b.id, ${STAMP} AS at, i.name, i.qty, i.price, i.cost_price, i.gst_percent,
              (i.price - i.cost_price) * i.qty AS profit
       FROM bill_items i JOIN bills b ON b.id = i.bill_id
       WHERE b.shop_id=$1 AND ${DAY} BETWEEN $2 AND $3 ORDER BY b.id, i.id`,
      [req.session.user.shop_id, from, to]
    );
    sendCsv(res, 'sale-items.csv',
      ['bill_no', 'date_time', 'item', 'qty', 'price', 'cost_price', 'gst_percent', 'profit'],
      r.rows.map(x => [x.id, x.at, safeText(x.name), x.qty, x.price, x.cost_price, x.gst_percent, x.profit]));
  } catch (e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});

router.get('/products.csv', requireOwner, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT name, barcode, unit, cost_price, sell_price, gst_percent, stock, low_stock_level, batch_no,
              to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date
       FROM products WHERE shop_id=$1 ORDER BY name`,
      [req.session.user.shop_id]
    );
    sendCsv(res, 'products.csv',
      ['name', 'barcode', 'unit', 'cost_price', 'sell_price', 'gst_percent', 'stock', 'low_stock_level', 'batch_no', 'expiry_date'],
      r.rows.map(x => [safeText(x.name), x.barcode, x.unit, x.cost_price, x.sell_price, x.gst_percent, x.stock, x.low_stock_level, x.batch_no, x.expiry_date]));
  } catch (e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});

router.get('/customers.csv', requireOwner, async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT name, phone, balance FROM customers WHERE shop_id=$1 ORDER BY name',
      [req.session.user.shop_id]
    );
    sendCsv(res, 'customers.csv', ['name', 'phone', 'balance_due'],
      r.rows.map(x => [safeText(x.name), x.phone, x.balance]));
  } catch (e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});

router.get('/backup.json', requireOwner, async (req, res) => {
  try {
    const id = req.session.user.shop_id;
    const q = async (sql) => (await pool.query(sql, [id])).rows;
    const backup = {
      exported_at: new Date().toISOString(),
      shop: (await q('SELECT name, phone, address, gstin, upi_id, use_expiry, use_gst, use_credit FROM shops WHERE id=$1'))[0],
      products: await q('SELECT * FROM products WHERE shop_id=$1 ORDER BY id'),
      customers: await q('SELECT * FROM customers WHERE shop_id=$1 ORDER BY id'),
      bills: await q('SELECT * FROM bills WHERE shop_id=$1 ORDER BY id'),
      bill_items: await q('SELECT i.* FROM bill_items i JOIN bills b ON b.id = i.bill_id WHERE b.shop_id=$1 ORDER BY i.id'),
      credit_payments: await q('SELECT * FROM credit_payments WHERE shop_id=$1 ORDER BY id')
    };
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="shopsmart-backup-${stamp}.json"`);
    res.send(JSON.stringify(backup, null, 2));
  } catch (e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});
module.exports = router;