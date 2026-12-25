function requireLogin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Please log in' });
  next();
}

function requireOwner(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Please log in' });
  if (req.session.user.role !== 'owner') return res.status(403).json({ error: 'Owner access only' });
  next();
}

module.exports = { requireLogin, requireOwner };