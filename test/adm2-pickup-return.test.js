// ADM-2 Record Pickup and Return
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, submit } = require('../testkit/helpers');

const resOf = (db, p) => db.prepare('SELECT r.* FROM reservations r JOIN cars c ON c.id = r.car_id WHERE c.plate = ? ORDER BY r.id').get(p);

test('ADM-2.1 staff can mark a reservation as picked up and later as returned', async () => {
  const { app, db } = makeApp();
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  const r = resOf(db, 'CRMS 301'); // Taylor, pickup today
  const list = await staff.get('/staff/pickups');
  assert.match(list.text, new RegExp(`R-${10000 + r.id}`));
  assert.match(list.text, /B5678-12345-67890/, 'licence number shown for verification');
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/pickup`, { note: 'Full tank' });
  let row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(r.id);
  assert.strictEqual(row.status, 'picked_up');
  assert.ok(row.picked_up_at);
  assert.strictEqual(row.pickup_note, 'Full tank');
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/return`, { note: 'No damage' });
  row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(r.id);
  assert.strictEqual(row.status, 'returned');
  assert.ok(row.returned_at);
});

test('ADM-2.2 the status change shows in the customer’s history', async () => {
  const { app, db } = makeApp();
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  const { agent: cust } = await loginAs(app, ...ACCOUNTS.customer2);
  const r = resOf(db, 'CRMS 301');
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/pickup`);
  assert.match((await cust.get('/reservations')).text, /Picked up/);
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/return`);
  assert.match((await cust.get('/reservations?tab=past')).text, new RegExp(`R-${10000 + r.id}[\\s\\S]*?Returned`));
});

test('ADM-2.3 a returned car becomes available for new searches', async () => {
  const { app, db } = makeApp();
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  const { agent: cust } = await loginAs(app, ...ACCOUNTS.customer);
  const search = () => cust.get(`/search?location_id=3&pickup=${day(0)}&return=${day(1)}`);
  assert.doesNotMatch((await search()).text, /Ford Explorer/, 'out on rental, so hidden');
  const r = resOf(db, 'CRMS 303');
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/return`);
  assert.match((await search()).text, /Ford Explorer/, 'returned early, so bookable again');
});

test('ADM-2 extra: future bookings cannot be picked up early and customers cannot open the page', async () => {
  const { app, db } = makeApp();
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  const r = resOf(db, 'CRWT 101'); // pickup in 3 days
  await submit(staff, '/staff/pickups', `/staff/reservations/${r.id}/pickup`);
  assert.strictEqual(db.prepare('SELECT status FROM reservations WHERE id = ?').get(r.id).status, 'confirmed');
  const { agent: cust } = await loginAs(app, ...ACCOUNTS.customer);
  assert.strictEqual((await cust.get('/staff/pickups')).status, 403);
});
