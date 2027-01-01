// Calendar helpers. Dates are 'YYYY-MM-DD' strings in a named time zone;
// instants are epoch milliseconds.
const formatters = new Map();

function parts(ms, zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(zone, f);
  }
  const out = {};
  for (const p of f.formatToParts(ms)) out[p.type] = p.value;
  return out;
}

export function isTimeZone(zone) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return typeof zone === 'string' && zone !== ''; }
  catch { return false; }
}

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function localDate(ms, zone) {
  const p = parts(ms, zone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Wall-clock minutes since midnight. */
export function localMinutes(ms, zone) {
  const p = parts(ms, zone);
  return Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60;
}

function offset(ms, zone) {
  const p = parts(ms, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** First instant of a local date. Correct on 23- and 25-hour days. */
export function dayStart(date, zone) {
  const utc = Date.parse(`${date}T00:00:00Z`);
  let t = utc - offset(utc, zone);
  t = utc - offset(t, zone);
  // Zones that change clocks at midnight have no 00:00 that day.
  if (localDate(t, zone) < date) t += 3600e3;
  return t;
}

export function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
}

export function isWeekend(date) {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
}
