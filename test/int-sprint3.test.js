// Integration: Sprint 3 modules working with Sprint 1 and 2 data
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, plate, submit } = require('../testkit/helpers');

test('INT-2 a booking, pickup, and return flow straight into the manager reports', async () => {
  const { app, db } = makeApp();
  const { agent: mgr } = await loginAs(app, ...ACCOUNTS.manager);
  const kpi = async (id) => Number(/id="k-[a-z]+">\$?([\d.]+)</.exec((await mgr.get(`/manager/reports?tab=daily&date=${day(0)}`)).text.split(`id="k-${id}"`)[1].replace(/^/, `id="k-${id}"`))[1]);
  const before = { pickups: await kpi('pickups'), active: await kpi('active') };
  const { agent: cust } = await loginAs(app, ...ACCOUNTS.customer);
  const rio = plate(db, 'CRWT 104');
  const booked = await submit(cust, `/cars/${rio.id}?pickup=${day(0)}&return=${day(2)}`, '/reservations', { car_id: rio.id, pickup: day(0), return: day(2) });
  const id = Number(new URL(booked.headers.location, 'http://x').searchParams.get('new'));
  assert.strictEqual(await kpi('pickups'), before.pickups + 1, 'new booking appears in the daily report');
  assert.strictEqual(await kpi('active'), before.active + 1);
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  await submit(staff, '/staff/pickups', `/staff/reservations/${id}/pickup`);
  const usage = (await mgr.get(`/manager/reports?tab=usage&from=${day(0)}&to=${day(1)}`)).text;
  assert.match(usage, /<td>Economy<\/td><td>4<\/td><td>1<\/td><td>2<\/td><td>25%<\/td>/, 'usage report counts the rental');
  await submit(cust, '/reservations', `/reservations/${id}/cancel`); // too late to cancel online
  assert.strictEqual(db.prepare('SELECT status FROM reservations WHERE id = ?').get(id).status, 'picked_up');
});

test('INT-3 deleting an account cancels upcoming bookings, frees the cars, and keeps reports anonymous but complete', async () => {
  const { app, db } = makeApp();
  const { agent: other } = await loginAs(app, ...ACCOUNTS.customer); // a second, separate session for the same user
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const { agent: mgr } = await loginAs(app, ...ACCOUNTS.manager);
  const prefs = async () => /<strong>(\d+)<\/strong> bookings/.exec((await mgr.get(`/manager/reports?tab=preferences&from=${day(-60)}&to=${day(60)}`)).text)[1];
  const before = await prefs();
  await submit(agent, '/profile', '/profile/delete', { password: ACCOUNTS.customer[1] });
  // Upcoming bookings were cancelled, so the Corolla is free again
  const { agent: taylor } = await loginAs(app, ...ACCOUNTS.customer2);
  assert.match((await taylor.get(`/search?location_id=1&pickup=${day(4)}&return=${day(6)}`)).text, /Toyota Corolla/);
  // Past rentals still count; upcoming ones no longer do
  assert.strictEqual(Number(await prefs()), Number(before) - 3);
  // Every other session for that user was ended too
  const stale = await other.get('/reservations');
  assert.strictEqual(stale.status, 302);
  // Nothing personal is left for staff to see
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  assert.doesNotMatch((await staff.get('/staff/pickups')).text, /Jordan|S1234/);
});

test('INT-4 Sprint 2 feedback: the 24-hour message tells customers which branch to call', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const crv = plate(db, 'CRWT 106');
  const id = Number(db.prepare(`INSERT INTO reservations (car_id, customer_id, pickup_date, return_date, total_price)
    VALUES (?, (SELECT id FROM users WHERE email = ?), ?, ?, 142)`).run(crv.id, ACCOUNTS.customer[0], day(0), day(2)).lastInsertRowid);
  assert.match((await agent.get('/reservations')).text, /call Waterloo: \(519\) 555-0101/);
  const edit = await submit(agent, '/reservations', `/reservations/${id}/edit`, { pickup: day(5), return: day(7) });
  assert.match(edit.text, /call the Waterloo branch at \(519\) 555-0101/);
});

test('INT-5 a car returned early counts as returned today, not on its booked return date', async () => {
  const { app, db } = makeApp();
  const explorer = db.prepare("SELECT r.id, r.return_date FROM reservations r JOIN cars c ON c.id = r.car_id WHERE c.model = 'Explorer' AND r.status = 'picked_up'").get();
  assert.ok(explorer.return_date > day(0), 'seed: the Explorer is due back later');
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  await submit(staff, '/staff/pickups', `/staff/reservations/${explorer.id}/return`, { note: 'early' });
  const { agent: mgr } = await loginAs(app, ...ACCOUNTS.manager);
  const today = (await mgr.get(`/manager/reports?tab=daily&date=${day(0)}`)).text;
  assert.match(today, /id="k-returns">1</);
  const due = (await mgr.get(`/manager/reports?tab=daily&date=${explorer.return_date}`)).text;
  assert.doesNotMatch(due, /Ford Explorer/, 'not counted again on the booked date');
});
