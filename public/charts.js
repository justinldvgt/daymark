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

// Rounded at the data end, square at the baseline.
const column = (x, y, w, h, round) => {
  const r = round ? Math.min(4, h, w / 2) : 0;
  return `M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}H${x + w - r}q${r},0 ${r},${r}V${y + h}Z`;
};

/** bars: [{ label, title, work, leisure }]; goalMs draws the daily goal line. */
export function totals(box, bars, goalMs) {
  const W = Math.max(300, box.clientWidth), H = 260, left = 38, top = 16, bottom = 26;
  const max = Math.max(3600e3, ...bars.map((b) => b.work + b.leisure), goalMs ?? 0);
  const step = [1, 2, 3, 4, 6, 8, 10, 12, 20, 24, 40, 50, 80, 100, 200, 400].find((s) => max / 3600e3 / s <= 5) ?? 1000;
  const ceiling = Math.ceil(max / 3600e3 / step) * step * 3600e3;
  const plot = H - top - bottom;
  const y = (ms) => top + plot * (1 - ms / ceiling);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  for (let h = 0; h * 3600e3 <= ceiling; h += step) {
    s.append(svg('line', { x1: left, x2: W, y1: y(h * 3600e3), y2: y(h * 3600e3), class: h ? 'grid' : 'axis' }),
      svg('text', { x: left - 8, y: y(h * 3600e3) + 4, 'text-anchor': 'end' }, `${h}h`));
  }
  const slot = (W - left) / bars.length;
  const w = Math.max(1, Math.min(24, slot * 0.62));
  const every = Math.ceil(bars.length / Math.max(1, Math.floor((W - left) / 58)));
  const hits = [];
  bars.forEach((b, i) => {
    const x = left + slot * i + (slot - w) / 2;
    const both = b.work > 0 && b.leisure > 0;
    const base = y(0), wh = base - y(b.work), lh = base - y(b.leisure);
    if (b.work) s.append(svg('path', { d: column(x, base - wh, w, wh, !both), class: 'work' }));
    if (b.leisure) { const gap = both ? Math.min(2, lh - 0.5) : 0; s.append(svg('path', { d: column(x, base - wh - lh, w, Math.max(0.5, lh - gap), true), class: 'leisure' })); }
    if (i % every === 0) s.append(svg('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle' }, b.label));
    hits.push(hover(svg('rect', { x: left + slot * i, y: top, width: slot, height: plot, class: 'hit' }), b.title,
      [['work', duration(b.work), 'Work'], ['leisure', duration(b.leisure), 'Leisure']]));
  });
  if (goalMs) s.append(svg('line', { x1: left, x2: W, y1: y(goalMs), y2: y(goalMs), class: 'target' }),
    svg('text', { x: W, y: y(goalMs) - 6, 'text-anchor': 'end' }, `Work goal ${goalMs / 3600e3}h`));
  s.append(...hits);
  box.replaceChildren(s);
}

/** rows: [{ label, title, segments }], midnight to midnight. */
export function timeline(box, rows, { rowHeight = 24, nowMin } = {}) {
  const W = Math.max(300, box.clientWidth), left = rows.some((r) => r.label) ? 70 : 0;
  const H = rows.length * rowHeight + 22, bar = Math.min(16, rowHeight - 8);
  const x = (min) => left + (W - left) * min / 1440;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  for (let h = 0; h <= 24; h += W < 560 ? 6 : 3)
    s.append(svg('line', { x1: x(h * 60), x2: x(h * 60), y1: 0, y2: H - 22, class: 'grid' }),
      svg('text', { x: x(h * 60), y: H - 5, 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle' }, `${String(h).padStart(2, '0')}:00`));
  rows.forEach((r, i) => {
    const cy = i * rowHeight + rowHeight / 2;
    if (r.label) s.append(svg('text', { x: 0, y: cy + 4 }, r.label));
    for (const g of r.segments) {
      const w = Math.max(1.5, x(g.endMin) - x(g.startMin) - 1);
      s.append(svg('rect', { x: x(g.startMin), y: cy - bar / 2, width: w, height: bar, rx: Math.min(3, w / 2), class: g.kind }));
      s.append(hover(svg('rect', { x: x(g.startMin) - 1, y: cy - rowHeight / 2, width: w + 2, height: rowHeight, class: 'hit' }), r.title,
        [[g.kind, `${clock(g.startMin)} to ${g.endMin === 1440 ? '24:00' : clock(g.endMin)}`, g.projectName ?? KIND[g.kind]], [null, duration(g.end - g.start), 'Duration']]));
    }
  });
  if (nowMin !== undefined) s.append(svg('line', { x1: x(nowMin), x2: x(nowMin), y1: 0, y2: H - 22, class: 'axis', 'stroke-width': 2 }));
  box.replaceChildren(s);
}
