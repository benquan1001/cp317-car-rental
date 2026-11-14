// UI-5 View Car Details
const { test } = require('node:test');
const assert = require('node:assert');
const { makeApp, loginAs, ACCOUNTS, day, plate } = require('../testkit/helpers');

test('UI-5.1 selecting a car in the search results opens its details page', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const accent = plate(db, 'CRWT 103');
  const results = await agent.get(`/search?location_id=1&pickup=${day(20)}&return=${day(22)}`);
  const link = `/cars/${accent.id}?pickup=${day(20)}&amp;return=${day(22)}`;
  assert.ok(results.text.includes(`href="${link}"`), 'results link to the details page with the chosen dates');
  const details = await agent.get(link.replace('&amp;', '&'));
  assert.strictEqual(details.status, 200);
  assert.match(details.text, /2023 Hyundai Accent/);
  assert.match(details.text, /Automatic/);
});

test('UI-5.2 the details page shows the daily rate and the correct total for the dates', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const accent = plate(db, 'CRWT 103'); // $39/day
  const res = await agent.get(`/cars/${accent.id}?pickup=${day(20)}&return=${day(23)}`);
  assert.match(res.text, /\$39\.00 &times; 3 days/);
  assert.match(res.text, /id="total">\$117\.00/);
});

test('UI-5 extra: a car already booked for the dates says so and disables the button', async () => {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const corolla = plate(db, 'CRWT 101'); // booked day 3 to 7
  const res = await agent.get(`/cars/${corolla.id}?pickup=${day(4)}&return=${day(6)}`);
  assert.match(res.text, /already booked for some of these dates/);
  assert.match(res.text, /type="submit" disabled/);
});
