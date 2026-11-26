// Express application. createApp() is used by server.js and by the automated tests.
const path = require('path');
const express = require('express');
const session = require('express-session');
const { openDb, CATEGORIES, TRANSMISSIONS } = require('./db');
const {
  hashPassword, checkPassword, attemptLogin, requireLogin, requireRole, HOME_BY_ROLE,
} = require('./auth');
const { validateRegistration, validateStaff, validateCar, validateSearch, validateProfile } = require('./validate');
const { searchAvailableCars, daysBetween } = require('./search');
const { SqliteSessionStore } = require('./sessionStore');
const { csrfProtection } = require('./csrf');
const R = require('./reservations');
const { localDate } = require('./dates');
const REP = require('./reports');
const crypto = require('crypto');

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // ACC-2: idle sessions end after 30 minutes

function createApp({ dbFile, db = openDb(dbFile), sessionSecret = process.env.SESSION_SECRET || 'dev-only-secret', idleMs = IDLE_TIMEOUT_MS } = {}) {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.locals.db = db;

  app.use(express.urlencoded({ extended: false }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use(session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true, // each request resets the idle timer
    store: new SqliteSessionStore(db, { defaultTtlMs: idleMs }),
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: idleMs },
  }));

  // Values every view can use
  app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;
    res.locals.path = req.path;
    res.locals.resNumber = R.number;
    res.locals.statusLabel = R.STATUS_LABEL;
    next();
  });
  app.use(csrfProtection); // checks every POST, after the view locals are ready
  const flash = (req, msg) => { req.session.flash = msg; };
  const locations = () => db.prepare('SELECT * FROM locations ORDER BY name').all();

  app.get('/', (req, res) => res.redirect(req.session.user ? HOME_BY_ROLE[req.session.user.role] : '/login'));

  /* ---------- ACC-1 Account Registration ---------- */
  app.get('/register', (req, res) => res.render('register', { title: 'Create account', values: {}, errors: [] }));

  app.post('/register', (req, res) => {
    const { data, errors } = validateRegistration(req.body);
    if (!errors.length && db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) {
      errors.push('An account with this email already exists.');
    }
    if (errors.length) {
      return res.status(400).render('register', { title: 'Create account', values: { ...data, password: '' }, errors });
    }
    db.prepare(`INSERT INTO users (first_name, last_name, email, licence_no, password_hash, role, consent_at)
                VALUES (?, ?, ?, ?, ?, 'customer', datetime('now'))`)
      .run(data.first_name, data.last_name, data.email, data.licence_no, hashPassword(data.password));
    flash(req, 'Account created. You can log in now.');
    res.redirect('/login');
  });

  app.get('/privacy', (req, res) => res.render('privacy', { title: 'Privacy notice' }));

  /* ---------- ACC-2 Login and Logout ---------- */
  app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect(HOME_BY_ROLE[req.session.user.role]);
    res.render('login', { title: 'Log in', error: null, email: '', next: req.query.next || '', deleted: req.query.deleted === '1' });
  });

  app.post('/login', (req, res, next) => {
    const { user, error } = attemptLogin(db, req.body.email, req.body.password);
    if (error) {
      return res.status(401).render('login', { title: 'Log in', error, email: req.body.email || '', next: req.body.next || '' });
    }
    // New session id on login to prevent session fixation
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = { id: user.id, first_name: user.first_name, role: user.role };
      const dest = typeof req.body.next === 'string' && req.body.next.startsWith('/') && !req.body.next.startsWith('//')
        ? req.body.next : HOME_BY_ROLE[user.role];
      res.redirect(dest);
    });
  });

  app.post('/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.redirect('/login');
    });
  });

  /* ---------- UI-1 Car Search ---------- */
  app.get('/search', requireLogin, (req, res) => {
    const searched = Boolean(req.query.pickup || req.query.return || req.query.location_id);
    let results = [];
    let errors = [];
    let data = { categories: [] };
    let days = 0;
    let ms = 0;
    if (searched) {
      ({ data, errors } = validateSearch(req.query));
      if (!errors.length) {
        const t0 = process.hrtime.bigint();
        results = searchAvailableCars(db, data);
        ms = Number(process.hrtime.bigint() - t0) / 1e6;
        days = daysBetween(data.pickup, data.ret);
      }
    }
    res.render('search', { title: 'Find a car', locations: locations(), categories: CATEGORIES, searched, data, errors, results, days, ms });
  });

  /* ---------- ADM-1 Manage Fleet (staff and managers) ---------- */
  const fleetAccess = requireRole('staff', 'manager');

  app.get('/staff/fleet', fleetAccess, (req, res) => {
    const show = req.query.show === 'retired' ? 'retired' : 'active';
    const cars = db.prepare(`SELECT c.*, l.name AS location FROM cars c JOIN locations l ON l.id = c.location_id
                             WHERE c.status = ? ORDER BY l.name, c.category, c.make`).all(show);
    const counts = db.prepare(`SELECT status, COUNT(*) n FROM cars GROUP BY status`).all()
      .reduce((a, r) => ({ ...a, [r.status]: r.n }), { active: 0, retired: 0 });
    res.render('fleet', { title: 'Fleet', cars, show, counts });
  });

  const carForm = (res, status, car, errors, isNew) => res.status(status).render('car-form', {
    title: isNew ? 'Add car' : 'Edit car', car, errors, isNew, locations: locations(), categories: CATEGORIES, transmissions: TRANSMISSIONS,
  });

  app.get('/staff/fleet/new', fleetAccess, (req, res) => carForm(res, 200, {}, [], true));

  app.post('/staff/fleet/new', fleetAccess, (req, res) => {
    const { data, errors } = validateCar(req.body, locations().map((l) => l.id));
    if (!errors.length && db.prepare('SELECT 1 FROM cars WHERE plate = ?').get(data.plate)) errors.push('A car with this plate already exists.');
    if (errors.length) return carForm(res, 400, data, errors, true);
    db.prepare(`INSERT INTO cars (plate, make, model, year, category, seats, transmission, daily_rate, location_id)
                VALUES (@plate, @make, @model, @year, @category, @seats, @transmission, @daily_rate, @location_id)`).run(data);
    flash(req, `${data.year} ${data.make} ${data.model} (${data.plate}) added to the fleet.`);
    res.redirect('/staff/fleet');
  });

  const findCar = (id) => db.prepare('SELECT * FROM cars WHERE id = ?').get(Number(id));

  app.get('/staff/fleet/:id/edit', fleetAccess, (req, res) => {
    const car = findCar(req.params.id);
    if (!car) return res.status(404).render('notfound', { title: 'Not found' });
    carForm(res, 200, car, [], false);
  });

  app.post('/staff/fleet/:id/edit', fleetAccess, (req, res) => {
    const car = findCar(req.params.id);
    if (!car) return res.status(404).render('notfound', { title: 'Not found' });
    const { data, errors } = validateCar(req.body, locations().map((l) => l.id));
    if (!errors.length && db.prepare('SELECT 1 FROM cars WHERE plate = ? AND id <> ?').get(data.plate, car.id)) errors.push('A car with this plate already exists.');
    if (errors.length) return carForm(res, 400, { ...data, id: car.id }, errors, false);
    db.prepare(`UPDATE cars SET plate=@plate, make=@make, model=@model, year=@year, category=@category, seats=@seats,
                transmission=@transmission, daily_rate=@daily_rate, location_id=@location_id, updated_at=datetime('now')
                WHERE id=@id`).run({ ...data, id: car.id });
    flash(req, `Changes to ${data.plate} saved.`);
    res.redirect('/staff/fleet');
  });

  // Retire = soft delete, so past reservations keep pointing at a real car
  app.post('/staff/fleet/:id/retire', fleetAccess, (req, res) => {
    const car = findCar(req.params.id);
    if (!car) return res.status(404).render('notfound', { title: 'Not found' });
    db.prepare(`UPDATE cars SET status='retired', updated_at=datetime('now') WHERE id=?`).run(car.id);
    flash(req, `${car.plate} retired. It no longer appears in search.`);
    res.redirect('/staff/fleet');
  });

  /* ---------- ACC-3 Role-Based Access (manager only) ---------- */
  const managerOnly = requireRole('manager');

  /* ---------- REP-1, REP-2, REP-3 Manager reports ---------- */
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const range = (q) => {
    const from = ISO.test(q.from || '') ? q.from : localDate(-30);
    const to = ISO.test(q.to || '') ? q.to : localDate(30);
    return from <= to ? { from, to, error: null } : { from, to, error: 'The start date must be on or before the end date.' };
  };
  app.get('/manager/reports', managerOnly, (req, res) => {
    const tab = ['daily', 'usage', 'preferences'].includes(req.query.tab) ? req.query.tab : 'daily';
    const view = { title: 'Reports', tab, error: null };
    if (tab === 'daily') {
      view.daily = REP.dailyReport(db, ISO.test(req.query.date || '') ? req.query.date : localDate());
    } else {
      const r = range(req.query);
      Object.assign(view, { from: r.from, to: r.to, error: r.error });
      if (!r.error) view[tab] = tab === 'usage' ? REP.usageReport(db, r.from, r.to) : REP.preferencesReport(db, r.from, r.to);
    }
    res.render('reports', view);
  });
  app.get('/manager/reports/usage.csv', managerOnly, (req, res) => {
    const r = range(req.query);
    if (r.error) return res.status(400).type('text').send(r.error);
    res.type('text/csv').attachment(`car-usage-${r.from}-to-${r.to}.csv`).send(REP.toCsv(REP.usageReport(db, r.from, r.to)));
  });

  const staffPage = (res, status, values, errors) => res.status(status).render('staff', {
    title: 'Staff accounts',
    accounts: db.prepare(`SELECT id, first_name, last_name, email, role, created_at FROM users
                          WHERE role IN ('staff','manager') ORDER BY role DESC, last_name`).all(),
    values, errors,
  });

  app.get('/manager/staff', managerOnly, (req, res) => staffPage(res, 200, {}, []));

  app.post('/manager/staff', managerOnly, (req, res) => {
    const { data, errors } = validateStaff(req.body);
    if (!errors.length && db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) errors.push('An account with this email already exists.');
    if (errors.length) return staffPage(res, 400, { ...data, password: '' }, errors);
    db.prepare(`INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)`)
      .run(data.first_name, data.last_name, data.email, hashPassword(data.password), data.role);
    flash(req, `${data.role === 'manager' ? 'Manager' : 'Staff'} account created for ${data.email}.`);
    res.redirect('/manager/staff');
  });


  /* ---------- UI-5 View Car Details ---------- */
  const customerOnly = requireRole('customer');
  const today = () => localDate();

  function detailsPage(req, res, status = 200, error = null) {
    const car = db.prepare(`SELECT c.*, l.name AS location FROM cars c JOIN locations l ON l.id = c.location_id
                            WHERE c.id = ? AND c.status = 'active'`).get(Number(req.params.id || req.body.car_id));
    if (!car) return res.status(404).render('notfound', { title: 'Not found' });
    const src = req.method === 'POST' ? req.body : req.query;
    const { data, errors } = validateSearch({ location_id: car.location_id, pickup: src.pickup, return: src.return });
    const datesOk = !errors.length;
    const days = datesOk ? daysBetween(data.pickup, data.ret) : 0;
    const available = datesOk && R.isAvailable(db, car.id, data.pickup, data.ret);
    res.status(status).render('car', { title: `${car.make} ${car.model}`, car, data, errors: src.pickup ? errors : [], datesOk, days, available, error });
  }

  app.get('/cars/:id', customerOnly, (req, res) => detailsPage(req, res));

  /* ---------- UI-2 Reserve Car ---------- */
  app.post('/reservations', customerOnly, (req, res) => {
    const carId = Number(req.body.car_id);
    const { data, errors } = validateSearch({ location_id: 1, pickup: req.body.pickup, return: req.body.return });
    req.params.id = carId;
    if (errors.length) return detailsPage(req, res, 400);
    try {
      const id = R.createReservation(db, { carId, customerId: req.session.user.id, pickup: data.pickup, ret: data.ret });
      flash(req, `Reservation ${R.number(id)} confirmed. Pay at pickup.`);
      res.redirect(`/reservations?new=${id}`);
    } catch (err) {
      if (R.isBookingConflict(err)) return detailsPage(req, res, 409, 'Sorry, this car was just booked for those dates. Please pick other dates or another car.');
      if (err.code === 'NO_CAR') return res.status(404).render('notfound', { title: 'Not found' });
      throw err;
    }
  });

  /* ---------- UI-4 View Rental History ---------- */
  app.get('/reservations', customerOnly, (req, res) => {
    const tab = req.query.tab === 'past' ? 'past' : 'upcoming';
    const all = db.prepare(`${R.RES_SELECT} WHERE r.customer_id = ? ORDER BY r.pickup_date`).all(req.session.user.id);
    const isUpcoming = (r) => ['confirmed', 'picked_up'].includes(r.status) && (r.return_date >= today() || r.status === 'picked_up');
    const upcoming = all.filter(isUpcoming);
    const past = all.filter((r) => !isUpcoming(r)).reverse();
    res.render('reservations', {
      title: 'My Reservations', tab, rows: tab === 'past' ? past : upcoming,
      counts: { upcoming: upcoming.length, past: past.length },
      canChange: (r) => R.canChange(r), highlight: Number(req.query.new) || 0,
    });
  });

  /* ---------- UI-3 Modify or Cancel Reservation ---------- */
  // A customer can only ever load their own reservation; anyone else's id looks like it does not exist.
  const ownReservation = (req) => db.prepare(`${R.RES_SELECT} WHERE r.id = ? AND r.customer_id = ?`)
    .get(Number(req.params.id), req.session.user.id);

  const editPage = (res, status, r, values, errors) => res.status(status).render('reservation-edit', {
    title: `Change ${R.number(r.id)}`, r, values, errors, changeable: R.canChange(r),
  });

  app.get('/reservations/:id/edit', customerOnly, (req, res) => {
    const r = ownReservation(req);
    if (!r) return res.status(404).render('notfound', { title: 'Not found' });
    editPage(res, 200, r, { pickup: r.pickup_date, ret: r.return_date }, []);
  });

  app.post('/reservations/:id/edit', customerOnly, (req, res) => {
    const r = ownReservation(req);
    if (!r) return res.status(404).render('notfound', { title: 'Not found' });
    if (!R.canChange(r)) return editPage(res, 409, r, { pickup: r.pickup_date, ret: r.return_date }, [`This reservation can no longer be changed online because pickup is less than 24 hours away. Please call the ${r.location} branch at ${r.branch_phone}.`]);
    const { data, errors } = validateSearch({ location_id: 1, pickup: req.body.pickup, return: req.body.return });
    if (errors.length) return editPage(res, 400, r, { pickup: req.body.pickup, ret: req.body.return }, errors);
    try {
      R.changeDates(db, r, data.pickup, data.ret);
    } catch (err) {
      if (!R.isBookingConflict(err)) throw err;
      return editPage(res, 409, r, { pickup: data.pickup, ret: data.ret }, ['This car is already booked for some of those dates. Try different dates.']);
    }
    flash(req, `${R.number(r.id)} moved to ${data.pickup} – ${data.ret}.`);
    res.redirect('/reservations');
  });

  app.post('/reservations/:id/cancel', customerOnly, (req, res) => {
    const r = ownReservation(req);
    if (!r) return res.status(404).render('notfound', { title: 'Not found' });
    if (!R.canChange(r)) {
      flash(req, `${R.number(r.id)} can no longer be cancelled online because pickup is less than 24 hours away. Please call the ${r.location} branch at ${r.branch_phone}.`);
      return res.redirect('/reservations');
    }
    db.prepare(`UPDATE reservations SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(r.id);
    flash(req, `${R.number(r.id)} cancelled.`);
    res.redirect('/reservations');
  });

  /* ---------- ADM-2 Record Pickup and Return (staff and managers) ---------- */
  app.get('/staff/pickups', fleetAccess, (req, res) => {
    const due = db.prepare(`${R.RES_SELECT} WHERE r.status = 'confirmed' AND r.pickup_date <= ? ORDER BY r.pickup_date`).all(today());
    const soon = db.prepare(`${R.RES_SELECT} WHERE r.status = 'confirmed' AND r.pickup_date > ? AND r.pickup_date <= date(?, '+7 days') ORDER BY r.pickup_date`).all(today(), today());
    const out = db.prepare(`${R.RES_SELECT} WHERE r.status = 'picked_up' ORDER BY r.return_date`).all();
    res.render('pickups', { title: 'Pickups & Returns', due, soon, out, today: today() });
  });

  const staffReservation = (req, status) => db.prepare('SELECT * FROM reservations WHERE id = ? AND status = ?')
    .get(Number(req.params.id), status);
  const note = (v) => String(v || '').trim().slice(0, 500) || null;

  app.post('/staff/reservations/:id/pickup', fleetAccess, (req, res) => {
    const r = staffReservation(req, 'confirmed');
    if (!r || r.pickup_date > today()) {
      flash(req, 'That reservation is not ready for pickup.');
      return res.redirect('/staff/pickups');
    }
    db.prepare(`UPDATE reservations SET status = 'picked_up', picked_up_at = datetime('now'), pickup_note = ?, updated_at = datetime('now')
                WHERE id = ?`).run(note(req.body.note), r.id);
    flash(req, `${R.number(r.id)} marked as picked up.`);
    res.redirect('/staff/pickups');
  });

  app.post('/staff/reservations/:id/return', fleetAccess, (req, res) => {
    const r = staffReservation(req, 'picked_up');
    if (!r) {
      flash(req, 'That car is not currently out on rental.');
      return res.redirect('/staff/pickups');
    }
    db.prepare(`UPDATE reservations SET status = 'returned', returned_at = datetime('now'), return_note = ?, updated_at = datetime('now')
                WHERE id = ?`).run(note(req.body.note), r.id);
    flash(req, `${R.number(r.id)} returned. The car is available again.`);
    res.redirect('/staff/pickups');
  });

  /* ---------- ACC-4 Manage or Delete Profile ---------- */
  const me = (req) => db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.user.id);
  const profilePage = (res, status, values, errors, deleteError = null) => res.status(status).render('profile', {
    title: 'Profile', values, errors, deleteError,
    active: db.prepare("SELECT COUNT(*) n FROM reservations WHERE customer_id = ? AND status = 'picked_up'").get(res.locals.user.id).n,
    upcoming: db.prepare("SELECT COUNT(*) n FROM reservations WHERE customer_id = ? AND status = 'confirmed'").get(res.locals.user.id).n,
  });

  app.get('/profile', customerOnly, (req, res) => profilePage(res, 200, me(req), []));

  app.post('/profile', customerOnly, (req, res) => {
    const { data, errors } = validateProfile(req.body);
    if (!errors.length && db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(data.email, req.session.user.id)) {
      errors.push('An account with this email already exists.');
    }
    if (errors.length) return profilePage(res, 400, { ...me(req), ...data }, errors);
    db.prepare('UPDATE users SET first_name = ?, last_name = ?, email = ? WHERE id = ?')
      .run(data.first_name, data.last_name, data.email, req.session.user.id);
    req.session.user.first_name = data.first_name;
    flash(req, 'Your details were saved.');
    res.redirect('/profile');
  });

  // Deleting removes personal data but keeps anonymized reservation rows so manager reports stay accurate.
  app.post('/profile/delete', customerOnly, (req, res, next) => {
    const user = me(req);
    if (!checkPassword(String(req.body.password || ''), user.password_hash)) {
      return profilePage(res, 400, user, [], 'Your password was not correct, so your account was not deleted.');
    }
    const active = db.prepare("SELECT 1 FROM reservations WHERE customer_id = ? AND status = 'picked_up'").get(user.id);
    if (active) return profilePage(res, 409, user, [], 'You have a car out on rental. You can delete your account after it is returned.');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE reservations SET status = 'cancelled', updated_at = datetime('now') WHERE customer_id = ? AND status = 'confirmed'").run(user.id);
      db.prepare(`UPDATE users SET first_name = 'Deleted', last_name = 'customer', email = ?, licence_no = NULL,
                  password_hash = ?, consent_at = NULL, failed_attempts = 0, locked_until = NULL, deleted_at = datetime('now')
                  WHERE id = ?`).run(`deleted-${user.id}@removed.invalid`, hashPassword(crypto.randomBytes(24).toString('hex')), user.id);
      db.prepare('DELETE FROM sessions WHERE sess LIKE ?').run(`%"id":${user.id},%`);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); return next(err); }
    req.session.destroy(() => { res.clearCookie('connect.sid'); res.redirect('/login?deleted=1'); });
  });

  app.use((req, res) => res.status(404).render('notfound', { title: 'Not found' }));
  return app;
}

module.exports = { createApp };
