// Shared test setup: a fresh in-memory database with demo data for every test.
const request = require('supertest');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../scripts/seed');

function makeApp(opts = {}) {
  const db = opts.db || openDb(opts.dbFile || ':memory:');
  if (!opts.noSeed) seed(db, { extraCars: opts.extraCars || 0 });
  const app = createApp({ db, sessionSecret: 'test', ...opts });
  return { app, db };
}

// Every form carries a CSRF token, so tests load the page first, read the token, then submit.
const tokenFrom = (html) => {
  const m = /name="_csrf" value="([0-9a-f]+)"/.exec(html);
  if (!m) throw new Error('No CSRF token on page');
  return m[1];
};

async function submit(agent, pagePath, postPath, data = {}) {
  const page = await agent.get(pagePath);
  return agent.post(postPath).type('form').send({ ...data, _csrf: tokenFrom(page.text) });
}

async function loginAs(app, email, password) {
  const agent = request.agent(app);
  const res = await submit(agent, '/login', '/login', { email, password });
  return { agent, res };
}

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const ACCOUNTS = {
  customer: ['customer@carrental.test', 'Customer123!'],
  customer2: ['taylor@carrental.test', 'Customer123!'],
  staff: ['staff@carrental.test', 'Staff123!'],
  manager: ['manager@carrental.test', 'Manager123!'],
};

const plate = (db, p) => db.prepare('SELECT * FROM cars WHERE plate = ?').get(p);

module.exports = { makeApp, loginAs, submit, tokenFrom, day, ACCOUNTS, request, plate };
