// Calendar dates in the server's local time zone (YYYY-MM-DD).
// Using UTC here made "today" roll over at 7 p.m. in Toronto, so evening searches for
// today's date were rejected as being in the past.
function localDate(offsetDays = 0, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

module.exports = { localDate };
