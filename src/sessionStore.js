// Session store backed by the SQLite sessions table (Sprint 2 security task).
// Sprint 1 kept sessions in memory, so every server restart logged everyone out.
const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(db, { defaultTtlMs = 30 * 60 * 1000 } = {}) {
    super();
    this.db = db;
    this.defaultTtlMs = defaultTtlMs;
    this.q = {
      get: db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?'),
      set: db.prepare(`INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)
                       ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires`),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      prune: db.prepare('DELETE FROM sessions WHERE expires < ?'),
    };
  }

  expiry(sess) {
    const e = sess && sess.cookie && sess.cookie.expires;
    return e ? new Date(e).getTime() : Date.now() + this.defaultTtlMs;
  }

  get(sid, cb) {
    try {
      const row = this.q.get.get(sid);
      if (!row) return cb(null, null);
      if (row.expires < Date.now()) { this.q.destroy.run(sid); return cb(null, null); }
      cb(null, JSON.parse(row.sess));
    } catch (err) { cb(err); }
  }

  set(sid, sess, cb = () => {}) {
    try {
      this.q.set.run(sid, JSON.stringify(sess), this.expiry(sess));
      if (Math.random() < 0.05) this.q.prune.run(Date.now()); // occasional clean-up of expired rows
      cb(null);
    } catch (err) { cb(err); }
  }

  touch(sid, sess, cb = () => {}) {
    try { this.q.touch.run(this.expiry(sess), sid); cb(null); } catch (err) { cb(err); }
  }

  destroy(sid, cb = () => {}) {
    try { this.q.destroy.run(sid); cb(null); } catch (err) { cb(err); }
  }
}

module.exports = { SqliteSessionStore };
