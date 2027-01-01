// The average week: how much of each hour is usually spent, per weekday.
// Pure functions without the page, so the tests can run them.

/**
 * days: the report's days, [{ date, segments: [{ startMin, endMin, kind }] }].
 * Returns seven rows, Monday first, of 24 average minutes (0 to 60), or null
 * where the period holds no such hour. Days before the first activity don't
 * count, nor do hours of `today` that `nowMin` hasn't reached.
 */
export function hourGrid(days, kind, today, nowMin) {
  const sum = Array.from({ length: 7 }, () => Array(24).fill(0));
  const count = Array.from({ length: 7 }, () => Array(24).fill(0));
  const first = days.findIndex((d) => d.segments.length);
  for (const d of first < 0 ? [] : days.slice(first)) {
    const row = (new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7;
    for (let h = 0; h < 24; h++) {
      if (d.date === today && h * 60 >= nowMin) break;
      let minutes = 0;
      for (const s of d.segments) if (s.kind === kind) minutes += Math.max(0, Math.min(s.endMin, h * 60 + 60) - Math.max(s.startMin, h * 60));
      sum[row][h] += Math.min(60, minutes); // the repeated hour of a 25-hour day
      count[row][h]++;
    }
  }
  return sum.map((r, i) => r.map((m, h) => (count[i][h] ? m / count[i][h] : null)));
}

/** The fullest hour as { row, hour, minutes }, or null when there is none. */
export function busiest(grid) {
  let best = null;
  grid.forEach((r, row) => r.forEach((minutes, hour) => { if (minutes > (best?.minutes ?? 0)) best = { row, hour, minutes }; }));
  return best;
}
