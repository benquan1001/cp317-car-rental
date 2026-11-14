// UI-4 View Rental History
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS } = require('../testkit/helpers');

test('UI-4.1 the page lists the logged-in customer’s reservations and no one else’s', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const page = (await agent.get('/reservations')).text + (await agent.get('/reservations?tab=past')).text;
  const mine = db.prepare('SELECT id FROM reservations WHERE customer_id = (SELECT id FROM users WHERE email = ?)').all(ACCOUNTS.customer[0]);
  const theirs = db.prepare('SELECT id FROM reservations WHERE customer_id = (SELECT id FROM users WHERE email = ?)').all(ACCOUNTS.customer2[0]);
  for (const { id } of mine) assert.ok(page.includes(`R-${10000 + id}`), `shows R-${10000 + id}`);
  for (const { id } of theirs) {
    assert.ok(!page.includes(`R-${10000 + id}`), `hides R-${10000 + id}`);
    assert.strictEqual((await agent.get(`/reservations/${id}/edit`)).status, 404, 'another customer’s booking cannot be opened');
  }
});

test('UI-4.2 each entry shows the car, dates, total price, and status', async () => {
  const { app } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const upcoming = (await agent.get('/reservations')).text;
  assert.match(upcoming, /2024 Toyota Corolla/);
  assert.match(upcoming, /\$192\.00/);           // 4 days at $48
  assert.match(upcoming, /Confirmed/);
  const past = (await agent.get('/reservations?tab=past')).text;
  assert.match(past, /2023 Honda Civic/);
  assert.match(past, /Returned/);
  assert.match(past, /Cancelled/);
});
