// UI-2 Reserve Car
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, plate, submit } = require('../testkit/helpers');

const reserve = (agent, car, from, to) => submit(agent, `/cars/${car.id}?pickup=${day(from)}&return=${day(to)}`,
  '/reservations', { car_id: car.id, pickup: day(from), return: day(to) });

test('UI-2.1 confirming the dates gives the customer a reservation number', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const res = await reserve(agent, plate(db, 'CRWT 103'), 20, 23);
  assert.strictEqual(res.status, 302);
  const row = db.prepare('SELECT * FROM reservations ORDER BY id DESC LIMIT 1').get();
  assert.strictEqual(row.status, 'confirmed');
  assert.strictEqual(row.total_price, 39 * 3);
  const page = await agent.get(res.headers.location);
  assert.match(page.text, new RegExp(`Reservation R-${10000 + row.id} confirmed`));
});

test('UI-2.2 the reserved car no longer appears in search for those dates', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const search = () => agent.get(`/search?location_id=1&pickup=${day(21)}&return=${day(22)}`);
  assert.match((await search()).text, /Hyundai Accent/);
  await reserve(agent, plate(db, 'CRWT 103'), 20, 23);
  assert.doesNotMatch((await search()).text, /Hyundai Accent/);
});

test('UI-2.3 when two customers book the same car at the same moment, only one succeeds', async () => {
  const { app, db } = makeApp();
  const { agent: a } = await loginAs(app, ...ACCOUNTS.customer);
  const { agent: b } = await loginAs(app, ...ACCOUNTS.customer2);
  const car = plate(db, 'CRWT 103');
  const [ra, rb] = await Promise.all([reserve(a, car, 20, 23), reserve(b, car, 21, 24)]);
  assert.deepStrictEqual([ra.status, rb.status].sort(), [302, 409]);
  const loser = ra.status === 409 ? ra : rb;
  assert.match(loser.text, /this car was just booked/);
  const active = db.prepare("SELECT COUNT(*) n FROM reservations WHERE car_id = ? AND status = 'confirmed'").get(car.id).n;
  assert.strictEqual(active, 1);
});

test('UI-2 extra: the database itself refuses an overlapping booking', () => {
  const { db } = makeApp();
  const corolla = plate(db, 'CRWT 101'); // booked day 3 to 7
  assert.throws(() => db.prepare(`INSERT INTO reservations (car_id, customer_id, pickup_date, return_date) VALUES (?, 1, ?, ?)`)
    .run(corolla.id, day(5), day(8)), /CAR_ALREADY_BOOKED/);
});

test('UI-2 extra: staff accounts cannot book and invalid dates are rejected', async () => {
  const { app, db } = makeApp();
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  assert.strictEqual((await staff.get(`/cars/${plate(db, 'CRWT 103').id}`)).status, 403);
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const res = await reserve(agent, plate(db, 'CRWT 103'), 22, 20);
  assert.strictEqual(res.status, 400);
  assert.match(res.text, /Return date must be after the pickup date/);
});
