// Cross-site request forgery protection (Sprint 2 security task).
// Every form carries a secret token tied to the user's session; a POST without it is refused,
// so another website cannot submit forms on a logged-in user's behalf.
const crypto = require('crypto');

function csrfProtection(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrfToken = req.session.csrf;

  if (req.method !== 'POST') return next();
  const sent = Buffer.from(String((req.body && req.body._csrf) || ''));
  const expected = Buffer.from(req.session.csrf);
  if (sent.length === expected.length && crypto.timingSafeEqual(sent, expected)) return next();
  res.status(403).render('expired', { title: 'Form expired' });
}

module.exports = { csrfProtection };
