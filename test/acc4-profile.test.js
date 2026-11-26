// ACC-4 Manage or Delete Profile
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, submit, request } = require('../testkit/helpers');

test('ACC-4.1 the customer can edit contact details and see the change saved', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const res = await submit(agent, '/profile', '/profile', { first_name: 'Jordyn', last_name: 'Smith', email: 'jordyn@example.com' });
  assert.strictEqual(res.status, 302);
  const page = await agent.get('/profile');
  assert.match(page.text, /Your details were saved/);
  assert.match(page.text, /value="jordyn@example.com"/);
  assert.match(page.text, /Hi, Jordyn/);
  assert.ok(db.prepare("SELECT 1 FROM users WHERE email = 'jordyn@example.com'").get());
  const dup = await submit(agent, '/profile', '/profile', { first_name: 'J', last_name: 'S', email: ACCOUNTS.customer2[0] });
  assert.strictEqual(dup.status, 400);
  assert.match(dup.text, /already exists/);
});

test('ACC-4.2 after confirming deletion, personal data is removed and the customer cannot log in', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const id = db.prepare('SELECT id FROM users WHERE email = ?').get(ACCOUNTS.customer[0]).id;
  const wrong = await submit(agent, '/profile', '/profile/delete', { password: 'not-my-password' });
  assert.strictEqual(wrong.status, 400);
  const res = await submit(agent, '/profile', '/profile/delete', { password: ACCOUNTS.customer[1] });
  assert.strictEqual(res.headers.location, '/login?deleted=1');
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  assert.deepStrictEqual([u.first_name, u.last_name, u.licence_no], ['Deleted', 'customer', null]);
  assert.ok(u.email.endsWith('@removed.invalid') && u.deleted_at);
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM reservations WHERE customer_id = ?').get(id).n, 6, 'reservation rows kept');
  const { res: login } = await loginAs(app, ...ACCOUNTS.customer);
  assert.strictEqual(login.status, 401);
});

test('ACC-4 extra: deletion is blocked while a car is out on rental', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer2); // Taylor has the Explorer out
  const page = await agent.get('/profile');
  assert.match(page.text, /car out on rental/);
  const res = await submit(agent, '/profile', '/profile/delete', { password: ACCOUNTS.customer2[1] });
  assert.strictEqual(res.status, 409);
  assert.ok(!db.prepare('SELECT deleted_at FROM users WHERE email = ?').get(ACCOUNTS.customer2[0]).deleted_at);
});

test('ACC-4 extra: staff and managers have no customer profile page', async () => {
  const { app } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.staff);
  assert.strictEqual((await agent.get('/profile')).status, 403);
  assert.strictEqual((await request(app).get('/profile')).status, 302);
});
