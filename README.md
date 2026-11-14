# Car Rental Management System

CP317A group project (Group G50). Sprint 1 built accounts, roles, fleet management, and car search. Sprint 2 adds car details, booking, changing or cancelling a booking, rental history, and staff pickup and return.

Built with Node.js, Express, EJS templates, and SQLite through Node's built-in `node:sqlite` module, so there is nothing native to compile.

## Run it

Requires Node.js 22.13 or newer (check with `node -v`). Node prints an "ExperimentalWarning: SQLite" line on start; that is expected.

```bash
npm install
npm run seed      # creates data/car_rental.db with demo data
npm start         # http://localhost:3000
```

Demo accounts (created by `npm run seed`):

| Role     | Email                    | Password      |
|----------|--------------------------|---------------|
| Manager  | manager@carrental.test   | Manager123!   |
| Staff    | staff@carrental.test     | Staff123!     |
| Customer | customer@carrental.test  | Customer123!  |
| Customer | taylor@carrental.test    | Customer123!  |

Or register a new customer at `/register`.

## Test it

```bash
npm test
```

Runs 47 automated tests in `test/`, one or more per acceptance criterion in the Product Backlog. Each test name starts with its story ID (for example `UI-2.3`). `SEC-` tests cover the security tasks and `INT-1` runs the whole booking flow end to end. Every test builds a fresh in-memory database, so tests never touch `data/`.

For the performance check with a 500-car fleet in the real database: `npm run seed -- --cars 500`.

## Sprint 1 scope

| Story | What works |
|-------|------------|
| ACC-1 Account Registration | `/register` with validation, duplicate-email check, 8-character minimum password, required privacy consent |
| ACC-2 Login and Logout | `/login`, `/logout`, bcrypt-hashed passwords, generic error message, 15-minute lockout after 5 failed attempts, 30-minute idle timeout |
| ACC-3 Role-Based Access | Server-side role checks on every staff and manager route; managers create staff accounts at `/manager/staff` |
| ADM-1 Manage Fleet | `/staff/fleet`: list, add, edit, and retire (soft delete) cars |
| UI-1 Car Search | `/search` by location, dates, and category; excludes cars with overlapping bookings; sorted by daily rate |

## Sprint 2 scope

| Story | What works |
|-------|------------|
| UI-5 View Car Details | `/cars/:id`: specs, daily rate, and total for the chosen dates |
| UI-2 Reserve Car | Book from the details page; reservation number (R-1xxxx); double booking blocked by a transaction plus a database trigger |
| UI-3 Modify or Cancel | Change dates or cancel from My Reservations until 24 hours before the 10:00 pickup |
| UI-4 Rental History | `/reservations` with Upcoming and Past tabs; customers only see their own bookings |
| ADM-2 Pickup and Return | `/staff/pickups`: verify licence, mark picked up, mark returned with optional notes |
| Security | CSRF token on every form; sessions stored in SQLite so logins survive a restart |

## Project layout

```
server.js            starts the app
src/app.js           routes
src/auth.js          password hashing, lockout, role middleware
src/db.js            SQLite schema
src/search.js        availability query
src/reservations.js  booking, change, cancel, and cutoff rules
src/csrf.js          CSRF protection for every form
src/sessionStore.js  SQLite-backed session store
src/validate.js      server-side input validation
views/               EJS pages
public/style.css     styles
scripts/seed.js      demo data
test/                automated acceptance tests
testkit/helpers.js   shared test setup
```

## Configuration

| Variable         | Default               | Purpose |
|------------------|-----------------------|---------|
| `PORT`           | `3000`                | Web server port |
| `DB_FILE`        | `data/car_rental.db`  | SQLite file |
| `SESSION_SECRET` | `dev-only-secret`     | Signs session cookies. Set a long random value outside local development. |
