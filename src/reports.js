// Manager reports (REP-1, REP-2, REP-3). All three read the same reservation data that
// customers create (UI-2, UI-3) and staff update (ADM-2), so they are only as good as that data.
const { CATEGORIES } = require('./db');
const { daysBetween } = require('./search');

const ACTIVE = "r.status IN ('confirmed','picked_up','returned')"; // everything except cancelled
// A car returned early (or late) ends its rental on the day staff marked it returned (ADM-2),
// not on the booked return date, so reports follow what actually happened at the counter.
const END = "CASE WHEN r.status = 'returned' AND r.returned_at IS NOT NULL THEN date(r.returned_at, 'localtime') ELSE r.return_date END";
const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

// REP-1: one day at a glance
function dailyReport(db, date) {
  const rows = db.prepare(`
    SELECT r.*, ${END} AS end_date, c.make, c.model, c.category, c.plate, l.name AS location
    FROM reservations r JOIN cars c ON c.id = r.car_id JOIN locations l ON l.id = c.location_id
    WHERE ${ACTIVE} AND r.pickup_date <= ? AND ${END} >= ?
    ORDER BY r.pickup_date`).all(date, date);
  const pickups = rows.filter((r) => r.pickup_date === date);
  const returns = rows.filter((r) => r.end_date === date);
  const active = rows.filter((r) => r.pickup_date <= date && r.end_date > date);
  const revenue = active.reduce((sum, r) => sum + (r.total_price || 0) / daysBetween(r.pickup_date, r.return_date), 0);
  return { date, pickups, returns, active, revenue: Math.round(revenue * 100) / 100 };
}

// REP-2: utilization = days rented / days available, per category, for an inclusive date range
function usageReport(db, from, to) {
  const endExcl = addDays(to, 1);
  const days = daysBetween(from, endExcl);
  const cars = db.prepare("SELECT category, COUNT(*) n FROM cars WHERE status = 'active' GROUP BY category").all()
    .reduce((a, r) => ({ ...a, [r.category]: r.n }), {});
  const res = db.prepare(`
    SELECT c.category, r.pickup_date, ${END} AS return_date FROM reservations r JOIN cars c ON c.id = r.car_id
    WHERE ${ACTIVE} AND r.pickup_date < ? AND ${END} > ?`).all(endExcl, from);
  const rows = CATEGORIES.map((category) => {
    const mine = res.filter((r) => r.category === category);
    const daysRented = mine.reduce((sum, r) => {
      const start = r.pickup_date > from ? r.pickup_date : from;
      const end = r.return_date < endExcl ? r.return_date : endExcl;
      return sum + Math.max(0, daysBetween(start, end));
    }, 0);
    const daysAvailable = (cars[category] || 0) * days;
    return {
      category, cars: cars[category] || 0, rentals: mine.length, daysRented, daysAvailable,
      utilization: daysAvailable ? Math.round((daysRented / daysAvailable) * 1000) / 10 : 0,
    };
  });
  return { from, to, days, rows };
}

const toCsv = (report) => ['Category,Cars,Rentals,Days rented,Days available,Utilization %']
  .concat(report.rows.map((r) => [r.category, r.cars, r.rentals, r.daysRented, r.daysAvailable, r.utilization].join(',')))
  .join('\n') + '\n';

// REP-3: aggregated preferences only. No names, emails, licence numbers, or customer ids leave this function.
const LENGTHS = [['1–2 days', 1, 2], ['3–4 days', 3, 4], ['5–7 days', 5, 7], ['8+ days', 8, Infinity]];
function preferencesReport(db, from, to) {
  const res = db.prepare(`
    SELECT c.category, l.name AS location, r.pickup_date, r.return_date
    FROM reservations r JOIN cars c ON c.id = r.car_id JOIN locations l ON l.id = c.location_id
    WHERE ${ACTIVE} AND r.pickup_date BETWEEN ? AND ?`).all(from, to);
  const total = res.length;
  const share = (n) => (total ? Math.round((n / total) * 1000) / 10 : 0);
  const tally = (key) => Object.entries(res.reduce((a, r) => ({ ...a, [key(r)]: (a[key(r)] || 0) + 1 }), {}))
    .map(([label, n]) => ({ label, n, pct: share(n) })).sort((a, b) => b.n - a.n);
  const length = (r) => {
    const n = daysBetween(r.pickup_date, r.return_date);
    return LENGTHS.find(([, lo, hi]) => n >= lo && n <= hi)[0];
  };
  return { from, to, total, categories: tally((r) => r.category), lengths: tally(length), locations: tally((r) => r.location) };
}

module.exports = { dailyReport, usageReport, preferencesReport, toCsv, addDays };
