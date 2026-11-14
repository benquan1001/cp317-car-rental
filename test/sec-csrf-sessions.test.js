// Sprint 2 security tasks carried over from Sprint 1: CSRF tokens and database-backed sessions
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeApp, loginAs, ACCOUNTS, day, plate, request } = require('../testkit/helpers');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

test('SEC-1 a form submitted without the CSRF token is refused', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const car = plate(db, 'CRWT 103');
  const before = db.prepare('SELECT COUNT(*) n FROM reservations').get().n;
  const res = await agent.post('/reservations').type('form').send({ car_id: car.id, pickup: day(20), return: day(22) });
  assert.strictEqual(res.status, 403);
  assert.match(res.text, /Form expired/);
  const forged = await agent.post('/reservations').type('form').send({ car_id: car.id, pickup: day(20), return: day(22), _csrf: 'f'.repeat(48) });
  assert.strictEqual(forged.status, 403);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM reservations').get().n, before);
  const anon = await request(app).post('/login').type('form').send({ email: ACCOUNTS.customer[0], password: ACCOUNTS.customer[1] });
  assert.strictEqual(anon.status, 403, 'login form needs a token too');
});

test('SEC-2 a login survives a server restart because sessions are stored in the database', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-')), 'test.db');
  const { app } = makeApp({ dbFile: file });
  const { res } = await loginAs(app, ...ACCOUNTS.customer);
  const cookie = res.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
  const restarted = createApp({ db: openDb(file), sessionSecret: 'test' }); // a brand-new app instance
  const after = await request(restarted).get('/search').set('Cookie', cookie);
  assert.strictEqual(after.status, 200);
  assert.match(after.text, /Hi, Jordan/);
});

test('SEC-2 logging out deletes the stored session', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const { submit } = require('../testkit/helpers');
  const n = () => db.prepare('SELECT COUNT(*) n FROM sessions').get().n;
  const before = n();
  await submit(agent, '/search', '/logout');
  assert.strictEqual(n(), before - 1);
});
