// Small SVG charts. All text goes in through textContent.
const NS = 'http://www.w3.org/2000/svg';
const tip = document.getElementById('tip');

export const duration = (ms) => {
  const m = Math.round(ms / 60e3);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const svg = (tag, attrs, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};
const KIND = { work: 'Work', leisure: 'Leisure' };
const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;

function showTip(target, title, rows, x, y) {
  tip.replaceChildren(el('div', { textContent: title }), ...rows.map(([kind, value, label]) =>
    el('div', {}, ...(kind ? [el('i', { className: kind })] : []), el('b', { textContent: value }), label)));
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const px = x ?? box.x + box.width / 2, py = y ?? box.y + Math.min(40, box.height / 2);
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, px + 14 + w > innerWidth ? px - w - 14 : px + 14))}px`;
  tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, py - h - 10 < 8 ? py + 14 : py - h - 10))}px`;
}
export const hideTip = () => { tip.hidden = true; };
export const tipOpen = () => !tip.hidden;
addEventListener('scroll', hideTip, { passive: true });
function hover(node, title, rows) {
  node.setAttribute('tabindex', 0);
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${title}: ${rows.map(([, v, l]) => `${l} ${v}`).join(', ')}`);
  node.addEventListener('pointermove', (e) => showTip(node, title, rows, e.clientX, e.clientY));
  node.addEventListener('focus', () => { if (node.matches(':focus-visible')) showTip(node, title, rows); });
  for (const e of ['pointerleave', 'blur']) node.addEventListener(e, hideTip);
  return node;
}

/**
 * points: [{ label, title, work, leisure }]; goalMs draws the daily goal line.
 * kinds: which lines to draw. current: the last point is still growing.
 */
export function curve(box, points, { goalMs, kinds = ['work', 'leisure'], current = false } = {}) {
  const W = Math.max(300, box.clientWidth), H = 260, left = 38, right = 14, top = 18, bottom = 28;
  const max = Math.max(3600e3, ...points.flatMap((p) => kinds.map((k) => p[k])), goalMs ?? 0);
  const step = [1, 2, 3, 4, 6, 8, 10, 12, 20, 24, 40, 50, 80, 100, 200, 400].find((s) => max / 3600e3 / s <= 4) ?? 1000;
  const ceiling = Math.ceil(max / 3600e3 / step) * step * 3600e3;
  const base = H - bottom;
  const y = (ms) => top + (base - top) * (1 - ms / ceiling);
  const slot = (W - left - right) / points.length;
  const x = (i) => left + slot * (i + 0.5);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  for (let h = 0; h * 3600e3 <= ceiling; h += step) {
    s.append(svg('line', { x1: left, x2: W, y1: y(h * 3600e3), y2: y(h * 3600e3), class: h ? 'grid' : 'axis' }),
      svg('text', { x: left - 8, y: y(h * 3600e3) + 4, 'text-anchor': 'end' }, `${h}h`));
  }
  if (goalMs) s.append(svg('line', { x1: left, x2: W, y1: y(goalMs), y2: y(goalMs), class: 'target' }),
    svg('text', { x: W, y: y(goalMs) - 6, 'text-anchor': 'end' }, `Work goal ${goalMs / 3600e3}h`));
  const every = Math.ceil(points.length / Math.max(1, Math.floor((W - left) / 58)));
  const last = points.length - 1;
  for (const kind of [...kinds].reverse()) { // work on top
    if (kind === 'leisure' && kinds.length > 1 && !points.some((p) => p.leisure)) continue;
    // Level at every point, so the line never swings past the real values.
    const line = points.map((p, i) => {
      if (!i) return `M${x(0)},${y(p[kind])}`;
      const mid = (x(i - 1) + x(i)) / 2;
      return `C${mid},${y(points[i - 1][kind])} ${mid},${y(p[kind])} ${x(i)},${y(p[kind])}`;
    }).join('');
    if (kind === 'work') s.append(svg('path', { d: `${line}V${base}H${x(0)}Z`, class: 'area' }));
    s.append(svg('path', { d: line, class: `curve ${kind === 'leisure' ? 'leisure' : ''}` }));
    points.forEach((p, i) => {
      if (points.length <= 31 || i === last) s.append(svg('circle', { cx: x(i), cy: y(p[kind]), r: points.length > 14 && i !== last ? 3 : 4.5,
        class: `point ${kind === 'leisure' ? 'leisure' : i === last && current ? 'last' : ''}` }));
    });
  }
  points.forEach((p, i) => {
    if ((last - i) % every === 0) s.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, p.label));
  });
  points.forEach((p, i) => s.append(hover(svg('rect', { x: left + slot * i, y: top, width: slot, height: base - top, class: 'hit' }), p.title,
    kinds.map((k) => [k, duration(p[k]), KIND[k]]))));
  box.replaceChildren(s);
}

/** Five steps from quiet to full; an hour barely used stays visible. */
export const shade = (level) => [0.2, 0.38, 0.56, 0.77, 1][level];

/** rows: [{ label, title, minutes: 24 averages or null }]; span: [from, to] hours. */
export function weekGrid(box, rows, [from, to], summary) {
  const W = Math.max(280, box.clientWidth), left = 40, rowHeight = 27, gap = W < 500 ? 2 : 4;
  const base = rows.length * rowHeight, H = base + 20;
  const slot = (W - left + gap) / (to - from);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': summary });
  const clockHour = (h) => `${String(h).padStart(2, '0')}:00`;
  const every = [1, 2, 3, 4, 6].find((n) => slot * n >= 52) ?? 6;
  for (let h = from; h < to; h++) if ((h - from) % every === 0) s.append(svg('text', { x: left + (h - from) * slot, y: H - 3 }, clockHour(h)));
  rows.forEach((r, i) => {
    s.append(svg('text', { x: 0, y: i * rowHeight + 16 }, r.label));
    for (let h = from; h < to; h++) {
      const m = r.minutes[h];
      const used = m >= 0.5;
      const cell = svg('rect', { x: left + (h - from) * slot, y: i * rowHeight, width: slot - gap, height: rowHeight - gap, rx: 4, class: used ? 'cell' : 'cell none' });
      if (used) cell.style.opacity = shade(Math.min(4, Math.floor(m / 12)));
      const show = (e) => {
        cell.classList.add('over');
        showTip(cell, `${r.title}, ${clockHour(h)} to ${clockHour(h + 1)}`, [[null, m === null ? 'No data yet' : duration(m * 60e3), m === null ? '' : 'on average']], e.clientX, e.clientY);
      };
      cell.addEventListener('pointermove', show);
      cell.addEventListener('pointerleave', () => { cell.classList.remove('over'); hideTip(); });
      s.append(cell);
    }
  });
  box.replaceChildren(s);
}

/** Whole hours around the given segments, in steps that suit the axis. */
export function hours(segments, least = [1440, 0], step = 1) {
  const from = Math.min(least[0], ...segments.map((g) => g.startMin));
  const to = Math.max(least[1], ...segments.map((g) => g.endMin));
  const unit = step * 60;
  return from < to ? [Math.floor(from / unit) * unit, Math.min(1440, Math.ceil(to / unit) * unit)] : [0, 1440];
}

/** rows: [{ label, title, segments }]; span: [from, to] in minutes of the day. */
export function timeline(box, rows, { rowHeight = 24, barHeight = 14, span = [0, 1440], nowMin } = {}) {
  const W = Math.max(280, box.clientWidth), left = rows.some((r) => r.label) ? 70 : 0;
  const head = nowMin === undefined ? 0 : 20;
  const base = head + rows.length * rowHeight, H = base + 22;
  const x = (min) => left + (W - left) * (min - span[0]) / (span[1] - span[0]);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  const step = [1, 2, 3, 4, 6].find((n) => (W - left) * n * 60 / (span[1] - span[0]) >= 76) ?? 6;
  for (let h = Math.ceil(span[0] / 60 / step) * step; h * 60 <= span[1]; h += step) {
    const at = x(h * 60);
    s.append(svg('line', { x1: at, x2: at, y1: head, y2: base, class: 'grid' }),
      svg('text', { x: at, y: H - 5, 'text-anchor': at < left + 20 ? 'start' : at > W - 20 ? 'end' : 'middle' }, `${String(h).padStart(2, '0')}:00`));
  }
  rows.forEach((r, i) => {
    const cy = head + i * rowHeight + rowHeight / 2;
    if (r.label) s.append(svg('text', { x: 0, y: cy + 4 }, r.label));
    for (const g of r.segments) {
      const w = Math.max(1.5, x(g.endMin) - x(g.startMin) - 1);
      s.append(svg('rect', { x: x(g.startMin), y: cy - barHeight / 2, width: w, height: barHeight, rx: Math.min(4, w / 2), class: g.kind }));
      s.append(hover(svg('rect', { x: x(g.startMin) - 1, y: cy - rowHeight / 2, width: w + 2, height: rowHeight, class: 'hit' }), r.title,
        [[g.kind, `${clock(g.startMin)} to ${g.endMin === 1440 ? '24:00' : clock(g.endMin)}`, g.projectName ?? KIND[g.kind]], [null, duration(g.end - g.start), 'Duration']]));
    }
  });
  if (nowMin !== undefined) {
    const at = x(nowMin);
    s.append(svg('line', { x1: at, x2: at, y1: head - 2, y2: base, class: 'nowline' }),
      svg('text', { x: at, y: 12, class: 'strong', 'text-anchor': at < 30 ? 'start' : at > W - 30 ? 'end' : 'middle' }, clock(nowMin)));
  }
  box.replaceChildren(s);
}
