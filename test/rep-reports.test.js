// REP-1 Daily Rentals Report, REP-2 Car Usage Report, REP-3 Customer Preferences Report
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day } = require('../testkit/helpers');
const { dailyReport, usageReport, preferencesReport } = require('../src/reports');

test('REP-1.1 the manager picks a date and sees pickups, returns, and active rentals', async () => {
  const { app } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.manager);
  const res = await agent.get(`/manager/reports?tab=daily&date=${day(0)}`);
  assert.strictEqual(res.status, 200);
  assert.match(res.text, /id="k-pickups">1</);   // Taylor's Camry is picked up today
  assert.match(res.text, /id="k-returns">0</);
  assert.match(res.text, /id="k-active">2</);    // Camry and the Explorer already out
  assert.match(res.text, /Toyota Camry/);
});

test('REP-1.2 the daily totals match the reservation records', () => {
  const { db } = makeApp();
  for (const offset of [-20, -2, 0, 1, 3, 5, 7]) {
    const date = day(offset);
    const r = dailyReport(db, date);
    const live = db.prepare("SELECT * FROM reservations WHERE status <> 'cancelled'").all();
    assert.strictEqual(r.pickups.length, live.filter((x) => x.pickup_date === date).length, `pickups ${date}`);
    assert.strictEqual(r.returns.length, live.filter((x) => x.return_date === date).length, `returns ${date}`);
    assert.strictEqual(r.active.length, live.filter((x) => x.pickup_date <= date && x.return_date > date).length, `active ${date}`);
  }
  assert.strictEqual(dailyReport(db, day(0)).revenue, 52 + 82); // $52/day Camry + $82/day Explorer
});

test('REP-2.1 the usage report shows rentals and utilization per category for a date range', async () => {
  const { app, db } = makeApp();
  const u = usageReport(db, day(3), day(6)); // 4 days
  const compact = u.rows.find((r) => r.category === 'Compact');
  // 4 active compact cars x 4 days = 16 available; Corolla (day 3-7) is rented all 4 days
  assert.deepStrictEqual([compact.cars, compact.rentals, compact.daysRented, compact.daysAvailable, compact.utilization], [4, 1, 4, 16, 25]);
  const { agent } = await loginAs(app, ...ACCOUNTS.manager);
  const page = await agent.get(`/manager/reports?tab=usage&from=${day(3)}&to=${day(6)}`);
  assert.match(page.text, /<td>Compact<\/td><td>4<\/td><td>1<\/td><td>4<\/td><td>25%<\/td>/);
  assert.match(page.text, /role="img"/, 'chart has an accessible name');
});

test('REP-2.2 the usage report can be exported to CSV', async () => {
  const { app } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.manager);
  const res = await agent.get(`/manager/reports/usage.csv?from=${day(3)}&to=${day(6)}`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  assert.match(res.headers['content-disposition'], /attachment; filename="?car-usage-/);
  const lines = res.text.trim().split('\n');
  assert.strictEqual(lines[0], 'Category,Cars,Rentals,Days rented,Days available,Utilization %');
  assert.ok(lines.includes('Compact,4,1,4,16,25'));
  assert.strictEqual(lines.length, 6);
});

test('REP-3.1 the preferences report shows popular categories, rental lengths, and pickup locations', () => {
  const { db } = makeApp();
  const p = preferencesReport(db, day(-60), day(60));
  assert.strictEqual(p.total, 7); // all bookings except the cancelled one
  assert.deepStrictEqual(p.categories[0], { label: 'Compact', n: 4, pct: 57.1 });
  assert.ok(p.lengths.some((l) => l.label === '3–4 days' && l.n === 7));
  assert.deepStrictEqual(p.locations.map((l) => l.label).sort(), ['Kitchener', 'Mississauga', 'Waterloo']);
});

test('REP-3.2 no individual customer can be identified from the preferences report', async () => {
  const { app } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.manager);
  const page = (await agent.get(`/manager/reports?tab=preferences&from=${day(-60)}&to=${day(60)}`)).text;
  for (const secret of ['Jordan', 'Smith', 'Taylor', 'Brown', 'customer@carrental.test', 'S1234-56789-01234', 'R-100']) {
    assert.ok(!page.includes(secret), `report must not contain ${secret}`);
  }
});

test('REP extra: only managers can open reports or download the CSV', async () => {
  const { app } = makeApp();
  for (const role of ['customer', 'staff']) {
    const { agent } = await loginAs(app, ...ACCOUNTS[role]);
    assert.strictEqual((await agent.get('/manager/reports?tab=usage')).status, 403, role);
    assert.strictEqual((await agent.get('/manager/reports/usage.csv')).status, 403, role);
  }
  const { agent } = await loginAs(app, ...ACCOUNTS.manager);
  const bad = await agent.get(`/manager/reports?tab=usage&from=${day(5)}&to=${day(1)}`);
  assert.match(bad.text, /start date must be on or before the end date/);
});
