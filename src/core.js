// Turns raw activity timestamps into time. Pure functions, nothing is stored:
// changing the idle limit therefore recalculates all history.
//
// event: { t, device, mode: 'auto'|'work'|'leisure', project: string|null }
// slice: { start, end, date, kind: 'work'|'leisure', project }
import { addDays, dayStart, isWeekend, localDate, localMinutes } from './time.js';

/** Two inputs this close together prove someone is really there. */
export const CONFIRM_MS = 90e3;

/**
 * Splits one device's events (sorted by time) into sessions. A pause longer
 * than idleMs ends a session and none of the pause counts. A session only
 * starts on an event that is followed by another within CONFIRM_MS, so a
 * bumped desk never starts the clock.
 */
export function findSessions(events, idleMs, confirmMs = CONFIRM_MS) {
  const sessions = [];
  let current = null;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (current && e.t - current.at(-1).t <= idleMs) { current.push(e); continue; }
    const next = events[i + 1];
    if (next && next.t - e.t <= confirmMs) sessions.push(current = [e]);
  }
  return sessions;
}

/** Labels session time: the stretch after an event carries that event's label. */
function labelled(session, now, idleMs) {
  const out = [];
  const add = (e, end) => {
    const last = out.at(-1);
    if (last && last.mode === e.mode && last.project === e.project) last.end = end;
    else if (end > e.t) out.push({ start: e.t, end, mode: e.mode, project: e.project, device: e.device });
  };
  for (let i = 1; i < session.length; i++) add(session[i - 1], session[i].t);
  const last = session.at(-1);
  if (now > last.t && now - last.t <= idleMs) add(last, now); // still running
  return out;
}

/** Cuts at local midnight and resolves 'auto' by day of the week. */
function byDay(piece, zone) {
  const out = [];
  let start = piece.start;
  while (start < piece.end) {
    const date = localDate(start, zone);
    const end = Math.min(piece.end, dayStart(addDays(date, 1), zone));
    const kind = piece.mode === 'auto' ? (isWeekend(date) ? 'leisure' : 'work') : piece.mode;
    out.push({ start, end, date, kind, project: kind === 'work' ? piece.project : null, device: piece.device });
    start = end;
  }
  return out;
}

// When devices overlap each minute counts once: work wins over leisure, a
// named project wins over none, then the lowest device id, so it is stable.
const rank = (a, b) =>
  (b.kind === 'work') - (a.kind === 'work')
  || (b.project !== null) - (a.project !== null)
  || (a.device < b.device ? -1 : a.device > b.device ? 1 : 0);

function flatten(pieces) {
  const edges = [];
  for (const p of pieces) edges.push({ t: p.start, p, on: true }, { t: p.end, p, on: false });
  edges.sort((a, b) => a.t - b.t);
  const active = new Set();
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const { t, p, on } = edges[i];
    if (on) active.add(p); else active.delete(p);
    const end = edges[i + 1]?.t;
    if (!active.size || end === undefined || end === t) continue;
    const top = [...active].sort(rank)[0];
    const last = out.at(-1);
    if (last && last.end === t && last.date === top.date && last.kind === top.kind && last.project === top.project) last.end = end;
    else out.push({ start: t, end, date: top.date, kind: top.kind, project: top.project });
  }
  return out;
}

/** All devices' events to one non-overlapping, labelled timeline. */
export function buildSlices(events, { idleMs, zone, now }) {
  const pieces = [];
  for (const list of Map.groupBy(events, (e) => e.device).values()) {
    list.sort((a, b) => a.t - b.t);
    for (const session of findSessions(list, idleMs))
      for (const piece of labelled(session, now, idleMs)) pieces.push(...byDay(piece, zone));
  }
  return flatten(pieces);
}

export function clip(slices, start, end) {
  return slices
    .filter((s) => s.end > start && s.start < end)
    .map((s) => ({ ...s, start: Math.max(s.start, start), end: Math.min(s.end, end) }));
}

/** Joins touching slices back into sessions. */
export function joinSessions(slices) {
  const out = [];
  for (const s of slices) {
    let last = out.at(-1);
    if (!last || last.end !== s.start) out.push(last = { start: s.start, end: s.end, work: 0, leisure: 0, projects: [] });
    last.end = s.end;
    last[s.kind] += s.end - s.start;
    if (s.project && !last.projects.includes(s.project)) last.projects.push(s.project);
  }
  return out;
}

export function dailyTotals(slices, from, to, zone) {
  const days = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { date: d, work: 0, leisure: 0, segments: [] });
  for (const s of slices) {
    const day = days.get(s.date);
    if (!day) continue;
    day[s.kind] += s.end - s.start;
    const startMin = localMinutes(s.start, zone);
    const endsAtMidnight = localDate(s.end, zone) !== s.date;
    day.segments.push({
      startMin, endMin: endsAtMidnight ? 1440 : Math.max(startMin, localMinutes(s.end, zone)),
      start: s.start, end: s.end, kind: s.kind, project: s.project,
    });
  }
  return [...days.values()];
}

export function summarise(slices) {
  const total = slices.reduce((n, s) => n + s.end - s.start, 0);
  const activeDays = new Set(slices.map((s) => s.date)).size;
  const longest = joinSessions(slices).reduce((n, s) => Math.max(n, s.end - s.start), 0);
  return { total, activeDays, average: activeDays ? total / activeDays : 0, longest };
}

export function projectTotals(slices) {
  const totals = new Map();
  for (const s of slices) if (s.kind === 'work') totals.set(s.project, (totals.get(s.project) ?? 0) + s.end - s.start);
  return [...totals].map(([id, ms]) => ({ id, ms })).sort((a, b) => b.ms - a.ms);
}
