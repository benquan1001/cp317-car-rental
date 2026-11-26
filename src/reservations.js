// Reservation rules shared by the customer (UI-2, UI-3, UI-4) and staff (ADM-2) routes.
const { daysBetween } = require('./search');

const PICKUP_HOUR = 10;            // cars are picked up at 10:00 on the pickup date
const CHANGE_CUTOFF_MS = 24 * 60 * 60 * 1000;

const number = (id) => `R-${10000 + id}`;

// Is the car active and free for the whole range? Optionally ignore one reservation (when moving it).
function isAvailable(db, carId, pickup, ret, ignoreId = 0) {
  return !db.prepare(`
    SELECT 1 FROM reservations
    WHERE car_id = ? AND id <> ? AND status IN ('confirmed','picked_up')
      AND pickup_date < ? AND return_date > ?`).get(carId, ignoreId, ret, pickup);
}

// UI-3: changes are allowed until 24 hours before the 10:00 pickup time
function canChange(res, now = Date.now()) {
  if (res.status !== 'confirmed') return false;
  const [y, m, d] = res.pickup_date.split('-').map(Number);
  const pickupAt = new Date(y, m - 1, d, PICKUP_HOUR).getTime();
  return pickupAt - now > CHANGE_CUTOFF_MS;
}

const isBookingConflict = (err) => /CAR_ALREADY_BOOKED/.test(String(err && err.message));

// UI-2: create a booking inside a write transaction. The availability check and the insert
// happen as one unit, and the database trigger is a second line of defence.
function createReservation(db, { carId, customerId, pickup, ret }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const car = db.prepare("SELECT * FROM cars WHERE id = ? AND status = 'active'").get(carId);
    if (!car) throw Object.assign(new Error('Car not found'), { code: 'NO_CAR' });
    if (!isAvailable(db, carId, pickup, ret)) throw new Error('CAR_ALREADY_BOOKED');
    const total = car.daily_rate * daysBetween(pickup, ret);
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO reservations (car_id, customer_id, pickup_date, return_date, status, total_price, updated_at)
      VALUES (?, ?, ?, ?, 'confirmed', ?, datetime('now'))`).run(carId, customerId, pickup, ret, total);
    db.exec('COMMIT');
    return Number(lastInsertRowid);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// UI-3: move a booking to new dates (same car), re-checking availability
function changeDates(db, res, pickup, ret) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!isAvailable(db, res.car_id, pickup, ret, res.id)) throw new Error('CAR_ALREADY_BOOKED');
    const rate = db.prepare('SELECT daily_rate FROM cars WHERE id = ?').get(res.car_id).daily_rate;
    db.prepare(`UPDATE reservations SET pickup_date = ?, return_date = ?, total_price = ?, updated_at = datetime('now')
                WHERE id = ?`).run(pickup, ret, rate * daysBetween(pickup, ret), res.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const RES_SELECT = `
  SELECT r.*, c.make, c.model, c.year, c.category, c.plate, c.daily_rate, l.name AS location, l.phone AS branch_phone,
         u.first_name, u.last_name, u.licence_no
  FROM reservations r
  JOIN cars c ON c.id = r.car_id
  JOIN locations l ON l.id = c.location_id
  JOIN users u ON u.id = r.customer_id`;

const STATUS_LABEL = { confirmed: 'Confirmed', picked_up: 'Picked up', returned: 'Returned', cancelled: 'Cancelled' };

module.exports = {
  number, isAvailable, canChange, isBookingConflict, createReservation, changeDates,
  RES_SELECT, STATUS_LABEL, PICKUP_HOUR,
};
