// UI-3 Modify or Cancel Reservation
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, plate, submit } = require('../testkit/helpers');

const resOf = (db, p) => db.prepare('SELECT r.* FROM reservations r JOIN cars c ON c.id = r.car_id WHERE c.plate = ? ORDER BY r.id').get(p);

test('UI-3.1 the customer can move the dates when the car is free for the new range', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const r = resOf(db, 'CRWT 101'); // Corolla, day 3 to 7
  const res = await submit(agent, `/reservations/${r.id}/edit`, `/reservations/${r.id}/edit`, { pickup: day(15), return: day(17) });
  assert.strictEqual(res.status, 302);
  const after = db.prepare('SELECT * FROM reservations WHERE id = ?').get(r.id);
  assert.deepStrictEqual([after.pickup_date, after.return_date, after.total_price], [day(15), day(17), 48 * 2]);
});

test('UI-3.1 moving onto dates the car is already booked for is refused', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const { agent: other } = await loginAs(app, ...ACCOUNTS.customer2);
  const car = plate(db, 'CRWT 101');
  await submit(other, `/cars/${car.id}?pickup=${day(15)}&return=${day(18)}`, '/reservations', { car_id: car.id, pickup: day(15), return: day(18) });
  const r = resOf(db, 'CRWT 101');
  const res = await submit(agent, `/reservations/${r.id}/edit`, `/reservations/${r.id}/edit`, { pickup: day(16), return: day(19) });
  assert.strictEqual(res.status, 409);
  assert.match(res.text, /already booked for some of those dates/);
  assert.strictEqual(db.prepare('SELECT pickup_date FROM reservations WHERE id = ?').get(r.id).pickup_date, day(3));
});

test('UI-3.2 the customer can cancel, and the car becomes available again', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const search = () => agent.get(`/search?location_id=1&pickup=${day(4)}&return=${day(6)}`);
  assert.doesNotMatch((await search()).text, /Toyota Corolla/);
  const r = resOf(db, 'CRWT 101');
  await submit(agent, '/reservations', `/reservations/${r.id}/cancel`);
  assert.strictEqual(db.prepare('SELECT status FROM reservations WHERE id = ?').get(r.id).status, 'cancelled');
  assert.match((await search()).text, /Toyota Corolla/);
});

test('UI-3.3 changes inside the 24-hour window are blocked with a message', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const crv = plate(db, 'CRWT 106');
  const id = Number(db.prepare(`INSERT INTO reservations (car_id, customer_id, pickup_date, return_date, total_price)
    VALUES (?, (SELECT id FROM users WHERE email = ?), ?, ?, 142)`).run(crv.id, ACCOUNTS.customer[0], day(0), day(2)).lastInsertRowid);
  const page = await agent.get('/reservations');
  assert.match(page.text, /Within 24 h of pickup/);
  const edit = await submit(agent, '/reservations', `/reservations/${id}/edit`, { pickup: day(5), return: day(7) });
  assert.strictEqual(edit.status, 409);
  assert.match(edit.text, /less than 24 hours away/);
  await submit(agent, '/reservations', `/reservations/${id}/cancel`);
  assert.strictEqual(db.prepare('SELECT status FROM reservations WHERE id = ?').get(id).status, 'confirmed');
});
