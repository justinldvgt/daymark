import assert from 'node:assert/strict';
import { busiest, hourGrid } from '../public/grid.js';
import test from 'node:test';
import { buildSlices, dailyTotals, findSessions, joinSessions, summarise } from '../src/core.js';
import { addDays, dayStart, isDate, localDate } from '../src/time.js';

const MIN = 60e3, H = 3600e3;
const zone = 'Europe/Berlin';
const monday = dayStart('2026-06-15', zone);
const ev = (t, o = {}) => ({ t, device: 'a', mode: 'auto', project: null, ...o });
const run = (from, to, o) => { const r = []; for (let t = from; t <= to; t += 30e3) r.push(ev(t, o)); return r; };
const build = (events, now = monday + 40 * 24 * H) => buildSlices(events, { idleMs: 30 * MIN, zone, now });
const spans = (minutes) => findSessions(minutes.map((m) => ev(m * MIN)), 30 * MIN).map((s) => [s[0].t / MIN, s.at(-1).t / MIN]);

test('a pause up to the limit counts, a longer one does not', () => {
  assert.deepEqual(spans([0, 1, 31, 32]), [[0, 32]]);
  assert.deepEqual(spans([0, 1, 31.1, 32]), [[0, 1], [31.1, 32]]);
});

test('an isolated bump neither starts nor backdates a session', () => {
  assert.deepEqual(spans([0, 1, 45]), [[0, 1]]);
  assert.deepEqual(spans([0, 1, 45, 90, 90.5]), [[0, 1], [90, 90.5]]);
  assert.deepEqual(spans([0]), []);
});

test('sessions split at midnight but stay one session', () => {
  const s = build(run(monday + 23 * H, monday + 25 * H));
  const days = dailyTotals(s, '2026-06-15', '2026-06-16', zone);
  assert.deepEqual(days.map((d) => d.work), [H, H]);
  assert.equal(days[0].segments[0].endMin, 1440);
  assert.equal(joinSessions(s).length, 1);
  assert.equal(summarise(s).longest, 2 * H);
});

test('auto means work on weekdays and leisure at weekends', () => {
  const sunday = dayStart('2026-06-14', zone);
  const days = dailyTotals(build(run(sunday + 23 * H, sunday + 25 * H)), '2026-06-14', '2026-06-15', zone);
  assert.deepEqual(days.map((d) => [d.work, d.leisure]), [[0, H], [H, 0]]);
});

test('overlapping devices count once, and work and projects win', () => {
  const s = build([
    ...run(monday + 9 * H, monday + 11 * H, { mode: 'leisure' }),
    ...run(monday + 10 * H, monday + 12 * H, { device: 'b', mode: 'work', project: 'p' }),
  ]);
  assert.deepEqual(s.map((x) => [x.kind, x.project, (x.end - x.start) / H]), [['leisure', null, 1], ['work', 'p', 2]]);
  assert.equal(summarise(s).total, 3 * H);
});

test('switching label mid-session splits time but not the session', () => {
  const s = build([...run(monday + 9 * H, monday + 10 * H - 1, { project: 'p' }), ...run(monday + 10 * H, monday + 11 * H, { mode: 'leisure', project: 'p' })]);
  assert.deepEqual(s.map((x) => [x.kind, x.project, x.end - x.start]), [['work', 'p', H], ['leisure', null, H]]);
  assert.equal(joinSessions(s).length, 1);
});

test('a session runs on to now until the idle limit passes', () => {
  const events = run(monday + 9 * H, monday + 10 * H);
  assert.equal(summarise(build(events, monday + 10 * H + 20 * MIN)).total, H + 20 * MIN);
  assert.equal(summarise(build(events, monday + 10 * H + 31 * MIN)).total, H);
});

test('days are 23 and 25 hours long when clocks change', () => {
  const len = (d) => (dayStart(addDays(d, 1), zone) - dayStart(d, zone)) / H;
  assert.equal(len('2026-03-29'), 23);
  assert.equal(len('2026-10-25'), 25);
  assert.equal(len('2026-06-15'), 24);
  for (const z of ['America/Santiago', 'Pacific/Auckland', 'Asia/Kolkata', 'America/Los_Angeles'])
    for (let d = '2026-01-01'; d < '2027-01-01'; d = addDays(d, 1)) {
      const t = dayStart(d, z);
      assert.equal(localDate(t, z), d); assert.ok(localDate(t - 1, z) < d, `${z} ${d}`);
    }
});

test('dates are validated', () => {
  assert.ok(isDate('2028-02-29'));
  for (const d of ['2027-02-29', '2027-13-01', 'x', null]) assert.ok(!isDate(d));
});

test('the week grid averages each hour over the days that had it', () => {
  const at = (from, to, kind = 'work') => ({ startMin: from * 60, endMin: to * 60, kind });
  const days = [
    { date: '2026-06-08', segments: [] }, // Monday before tracking began: not counted
    { date: '2026-06-15', segments: [at(9, 10.5), at(20, 21, 'leisure')] },
    { date: '2026-06-22', segments: [at(9.5, 10)] }, // today, at 10:30
  ];
  const grid = hourGrid(days, 'work', '2026-06-22', 630);
  assert.equal(grid[0][9], 45);
  assert.equal(grid[0][10], 15);
  assert.equal(grid[0][11], 0); // today has not got there yet, so only the 15th counts
  assert.equal(grid[0][20], 0);
  assert.equal(grid[1][9], null);
  assert.deepEqual(busiest(grid), { row: 0, hour: 9, minutes: 45 });
  assert.equal(busiest(hourGrid([], 'work', '2026-06-22', 630)), null);
});
