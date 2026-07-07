const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const SECRET = process.env.JWT_SECRET || 'bot-panel-secret-change-me';

exports.hash = pw => bcrypt.hashSync(pw, 10);
exports.verify = (pw, h) => bcrypt.compareSync(pw, h);
exports.sign = p => jwt.sign(p, SECRET, { expiresIn: '7d' });
exports.verifyToken = t => { try { return jwt.verify(t, SECRET); } catch { return null; } };

exports.authMiddleware = (req, res, next) => {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  const u = exports.verifyToken(h.split(' ')[1]);
  if (!u) return res.status(401).json({ error: 'Invalid token' });
  req.user = u; next();
};
