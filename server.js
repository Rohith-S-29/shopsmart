require('dotenv').config();
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const path = require('path');
const pool = require('./db/pool');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());

app.use(session({
  store: new pgSession({ pool, tableName: 'session' }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
   cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 * 7,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax'
  }
}));

app.use(express.static(path.join(__dirname, 'public')));

app.use('/api/auth', require('./routes/auth'));

app.use('/api/products', require('./routes/products'));

app.use('/api/shop', require('./routes/shop'));
app.use('/api/bills', require('./routes/bills'));
app.use('/api/customers', require('./routes/customers'));
app.use('/api/invoice', require('./routes/invoice'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/rescue', require('./routes/rescue'));
app.use('/api/credit', require('./routes/credit'));
app.use('/api/feedback', require('./routes/feedback'));
app.get('/api/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`ShopSmart running on http://localhost:${PORT}`));