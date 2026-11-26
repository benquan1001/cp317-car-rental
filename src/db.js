// Database setup: opens SQLite and creates the schema if it does not exist yet.
// Uses Node's built-in SQLite module (Node 22.13+), so there is no native package to compile.
const { DatabaseSync } = require('node:sqlite');

const CATEGORIES = ['Economy', 'Compact', 'SUV', 'Van', 'Luxury'];
const TRANSMISSIONS = ['Automatic', 'Manual'];
const ROLES = ['customer', 'staff', 'manager'];
const LOCATIONS = ['Waterloo', 'Kitchener', 'Mississauga'];
// Fictional 555 numbers for the demo branches
const BRANCH_PHONES = { Waterloo: '(519) 555-0101', Kitchener: '(519) 555-0102', Mississauga: '(905) 555-0103' };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name      TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  licence_no      TEXT,                       -- customers only (ACC-1)
  password_hash   TEXT NOT NULL,              -- bcrypt, salted (ACC-2)
  role            TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer','staff','manager')),
  consent_at      TEXT,                       -- when the customer accepted the privacy notice
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER,                    -- epoch ms; NULL when not locked
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS locations (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS cars (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plate        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  make         TEXT NOT NULL,
  model        TEXT NOT NULL,
  year         INTEGER NOT NULL,
  category     TEXT NOT NULL CHECK (category IN ('Economy','Compact','SUV','Van','Luxury')),
  seats        INTEGER NOT NULL,
  transmission TEXT NOT NULL CHECK (transmission IN ('Automatic','Manual')),
  daily_rate   REAL NOT NULL CHECK (daily_rate > 0),
  location_id  INTEGER NOT NULL REFERENCES locations(id),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Reservations: created by customers (UI-2), changed or cancelled (UI-3),
-- and moved through pickup and return by staff (ADM-2).
CREATE TABLE IF NOT EXISTS reservations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  car_id      INTEGER NOT NULL REFERENCES cars(id),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  pickup_date TEXT NOT NULL,   -- YYYY-MM-DD
  return_date TEXT NOT NULL,   -- YYYY-MM-DD, must be after pickup_date
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','picked_up','returned','cancelled')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (return_date > pickup_date)
);

CREATE INDEX IF NOT EXISTS idx_res_car_dates ON reservations(car_id, pickup_date, return_date);
CREATE INDEX IF NOT EXISTS idx_res_customer ON reservations(customer_id);
CREATE INDEX IF NOT EXISTS idx_cars_search ON cars(status, location_id, category);

-- Sessions live in the database so logins survive a server restart (Sprint 2 security task)
CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  sess    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
`;

// Columns added in Sprint 2. ALTER TABLE keeps existing Sprint 1 databases working.
const RESERVATION_COLUMNS = {
  total_price: 'REAL',
  picked_up_at: 'TEXT',
  returned_at: 'TEXT',
  pickup_note: 'TEXT',
  return_note: 'TEXT',
  updated_at: 'TEXT',
};

// Database-level guard against double booking (UI-2). Even if two requests slip past the
// application check, SQLite refuses any active booking that overlaps another one for the same car.
const TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS no_overlap_insert
BEFORE INSERT ON reservations
WHEN NEW.status IN ('confirmed','picked_up')
BEGIN
  SELECT RAISE(ABORT, 'CAR_ALREADY_BOOKED')
  WHERE EXISTS (SELECT 1 FROM reservations r
                WHERE r.car_id = NEW.car_id AND r.status IN ('confirmed','picked_up')
                  AND r.pickup_date < NEW.return_date AND r.return_date > NEW.pickup_date);
END;

CREATE TRIGGER IF NOT EXISTS no_overlap_update
BEFORE UPDATE OF pickup_date, return_date, status, car_id ON reservations
WHEN NEW.status IN ('confirmed','picked_up')
BEGIN
  SELECT RAISE(ABORT, 'CAR_ALREADY_BOOKED')
  WHERE EXISTS (SELECT 1 FROM reservations r
                WHERE r.id <> NEW.id AND r.car_id = NEW.car_id AND r.status IN ('confirmed','picked_up')
                  AND r.pickup_date < NEW.return_date AND r.return_date > NEW.pickup_date);
END;
`;

function openDb(file = 'data/car_rental.db') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const have = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  for (const [col, type] of Object.entries(RESERVATION_COLUMNS)) {
    if (!have.includes(col)) db.exec(`ALTER TABLE reservations ADD COLUMN ${col} ${type}`);
  }
  db.exec(TRIGGERS);
  // Sprint 3: account deletion (ACC-4) and branch phone numbers for the 24-hour message (PO feedback)
  const addCol = (table, col, type) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };
  addCol('users', 'deleted_at', 'TEXT');
  addCol('locations', 'phone', 'TEXT');
  const addLoc = db.prepare('INSERT OR IGNORE INTO locations (name) VALUES (?)');
  for (const name of LOCATIONS) addLoc.run(name);
  const setPhone = db.prepare('UPDATE locations SET phone = ? WHERE name = ? AND phone IS NULL');
  for (const [name, phone] of Object.entries(BRANCH_PHONES)) setPhone.run(phone, name);
  return db;
}

module.exports = { openDb, CATEGORIES, TRANSMISSIONS, ROLES, LOCATIONS };
