// Integration: the Sprint 1 and Sprint 2 modules working together end to end
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, plate, submit, request } = require('../testkit/helpers');

test('INT-1 sign up, search, view details, reserve, pick up, return, and see it in history', async () => {
  const { app, db } = makeApp();
  // Sprint 1: register and log in (ACC-1, ACC-2)
  const visitor = request.agent(app);
  await submit(visitor, '/register', '/register', {
    first_name: 'Ava', last_name: 'Nguyen', email: 'ava@example.com', licence_no: 'N1234-56789-01234', password: 'longpassword', consent: 'on',
  });
  const { agent: ava } = await loginAs(app, 'ava@example.com', 'longpassword');
  // Sprint 1: search (UI-1) -> Sprint 2: details (UI-5) -> reserve (UI-2)
  const rio = plate(db, 'CRWT 104');
  const results = await ava.get(`/search?location_id=1&pickup=${day(0)}&return=${day(2)}&category=Economy`);
  assert.match(results.text, /Kia Rio/);
  const booked = await submit(ava, `/cars/${rio.id}?pickup=${day(0)}&return=${day(2)}`, '/reservations', { car_id: rio.id, pickup: day(0), return: day(2) });
  assert.strictEqual(booked.status, 302);
  const id = Number(new URL(booked.headers.location, 'http://x').searchParams.get('new'));
  assert.doesNotMatch((await ava.get(`/search?location_id=1&pickup=${day(0)}&return=${day(2)}&category=Economy`)).text, /Kia Rio/);
  // Sprint 1 fleet + roles (ADM-1, ACC-3) -> Sprint 2 pickup and return (ADM-2)
  const { agent: staff } = await loginAs(app, ...ACCOUNTS.staff);
  assert.match((await staff.get('/staff/pickups')).text, /Ava Nguyen/);
  await submit(staff, '/staff/pickups', `/staff/reservations/${id}/pickup`);
  await submit(staff, '/staff/pickups', `/staff/reservations/${id}/return`);
  // Sprint 2 history (UI-4) shows the finished rental; the car is bookable again
  assert.match((await ava.get('/reservations?tab=past')).text, new RegExp(`R-${10000 + id}[\\s\\S]*?Returned`));
  assert.match((await ava.get(`/search?location_id=1&pickup=${day(0)}&return=${day(2)}&category=Economy`)).text, /Kia Rio/);
});
