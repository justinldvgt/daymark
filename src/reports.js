import { buildSlices, clip, dailyTotals, joinSessions, projectTotals, summarise } from './core.js';
import { addDays, dayStart, daysBetween, isWeekend, localDate } from './time.js';

const DAY = 864e5;

// Loading a day either side means sessions crossing the edge of the range are
// recognised in full before being clipped to it.
function slicesFor(store, start, end, { now, device }) {
  const { idleMinutes, timeZone } = store.settings();
  const events = store.events(start - DAY, Math.min(end + DAY, now + 1), device);
  return clip(buildSlices(events, { idleMs: idleMinutes * 60e3, zone: timeZone, now }), start, end);
}

export function live(store, now = Date.now()) {
  const { timeZone, goalHours } = store.settings();
  const today = localDate(now, timeZone);
  const start = dayStart(today, timeZone);
  const all = slicesFor(store, start - DAY, now, { now });
  const slices = clip(all, start, now);
  const [day] = dailyTotals(slices, today, today, timeZone);
  const last = joinSessions(all).at(-1);
  return {
    now, goalMs: goalHours * 3600e3, ...day,
    session: last?.end === now ? { start: last.start, ms: last.end - last.start } : null,
  };
}

/** q: { from, to, kind?, project?, device?, days? }; from 'all' starts at the first event. */
export function report(store, q, now = Date.now()) {
  const { timeZone } = store.settings();
  const today = localDate(now, timeZone);
  const to = q.to > today ? today : q.to;
  const everything = q.from === 'all';
  let from = everything ? localDate(store.firstEvent() ?? now, timeZone) : q.from;
  if (from > to) from = to;

  const keep = (s) =>
    (!q.kind || s.kind === q.kind)
    && (!q.project || (s.kind === 'work' && s.project === (q.project === 'none' ? null : q.project)))
    && (!q.days || isWeekend(s.date) === (q.days === 'weekend'));
  const load = (start, end) => slicesFor(store, start, end, { now, device: q.device }).filter(keep);

  const slices = load(dayStart(from, timeZone), Math.min(dayStart(addDays(to, 1), timeZone), now));

  let previous = null;
  if (!everything) {
    const length = daysBetween(from, to) + 1;
    const prevTo = addDays(to, -length);
    // A day in progress is compared with the same stretch of the earlier day.
    const end = to === today
      ? Math.min(dayStart(prevTo, timeZone) + now - dayStart(today, timeZone), dayStart(addDays(prevTo, 1), timeZone))
      : dayStart(addDays(prevTo, 1), timeZone);
    previous = summarise(load(dayStart(addDays(from, -length), timeZone), end));
  }

  const days = dailyTotals(slices, from, to, timeZone)
    .filter((d) => !q.days || isWeekend(d.date) === (q.days === 'weekend'));
  return {
    from, to, timeZone, days,
    summary: { ...summarise(slices), days: days.length }, previous,
    projects: projectTotals(slices),
    sessions: joinSessions(slices).reverse().slice(0, 50),
  };
}
