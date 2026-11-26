// UI-6 Accessible Booking Flow: checks that can run without a browser.
// A full keyboard-only walkthrough and an axe-core scan in Chromium were also run (see the Sprint 03 report).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { makeApp, loginAs, ACCOUNTS, day, plate } = require('../testkit/helpers');

async function bookingFlowPages() {
  const { app, db } = makeApp();
  const { agent } = await loginAs(app, ...ACCOUNTS.customer);
  const r = db.prepare('SELECT id FROM reservations WHERE customer_id = (SELECT id FROM users WHERE email = ?) AND status = ? ORDER BY id DESC').get(ACCOUNTS.customer[0], 'confirmed');
  const urls = ['/search', `/search?location_id=1&pickup=${day(20)}&return=${day(22)}`, `/cars/${plate(db, 'CRWT 103').id}?pickup=${day(20)}&return=${day(22)}`,
    '/reservations', '/reservations?tab=past', `/reservations/${r.id}/edit`, '/profile'];
  const pages = [];
  for (const u of urls) pages.push([u, (await agent.get(u)).text]);
  pages.push(['/login', (await require('supertest')(app).get('/login')).text]);
  pages.push(['/register', (await require('supertest')(app).get('/register')).text]);
  return pages;
}

test('UI-6.2 every visible form field in the booking flow has a programmatic label', async () => {
  for (const [url, html] of await bookingFlowPages()) {
    const doc = new JSDOM(html).window.document;
    for (const el of doc.querySelectorAll('input:not([type=hidden]), select, textarea')) {
      const label = el.id && doc.querySelector(`label[for="${el.id}"]`);
      assert.ok(label && label.textContent.trim(), `${url}: ${el.outerHTML.slice(0, 60)} has no label`);
    }
    assert.ok(doc.documentElement.getAttribute('lang'), `${url}: page language set`);
    assert.ok(doc.querySelector('a.skip[href="#main"]') && doc.querySelector('main#main'), `${url}: skip link`);
  }
});

test('UI-6.1 every control is keyboard reachable (native links and buttons, no positive tabindex)', async () => {
  for (const [url, html] of await bookingFlowPages()) {
    const doc = new JSDOM(html).window.document;
    assert.strictEqual(doc.querySelectorAll('[onclick]:not(button):not(a)').length, 0, `${url}: click handlers on non-controls`);
    for (const el of doc.querySelectorAll('[tabindex]')) assert.ok(Number(el.getAttribute('tabindex')) <= 0, `${url}: positive tabindex`);
    for (const b of doc.querySelectorAll('button, a.btn')) assert.ok(b.textContent.trim(), `${url}: control without text`);
  }
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.match(css, /:focus-visible\s*{[^}]*outline/, 'visible focus ring');
});

// WCAG 2.2 relative luminance and contrast ratio
const lum = (hex) => {
  const [r, g, b] = hex.match(/\w\w/g).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('UI-6.3 text colour pairs meet the 4.5:1 contrast minimum', () => {
  const pairs = [
    ['#1b1f24', '#ffffff', 'body text'], ['#1b1f24', '#f5f6f8', 'body text on page'], ['#4a5360', '#ffffff', 'hints'],
    ['#4a5360', '#f5f6f8', 'hints on page'], ['#ffffff', '#1d4ed8', 'primary button'], ['#1d4ed8', '#ffffff', 'links'],
    ['#14532d', '#e7f5ec', 'success message'], ['#8a1c1c', '#fdecec', 'error message'], ['#ffffff', '#b91c1c', 'delete button'],
    ['#1e3a8a', '#e8efff', 'Confirmed badge'], ['#713f12', '#fff4d6', 'Picked up badge'], ['#374151', '#f1f1f1', 'Cancelled badge'],
    ['#4b5563', '#f3f4f6', 'disabled control'],
  ];
  for (const [fg, bg, what] of pairs) {
    const r = ratio(fg, bg);
    assert.ok(r >= 4.5, `${what}: ${r.toFixed(2)}:1`);
  }
});
