import { duration, el, hideTip, timeline, totals } from './charts.js';

const $ = (id) => document.getElementById(id);
const filters = $('filters');
const state = { range: '7', view: 'totals', config: null, report: null, live: null, request: 0 };

class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong.');
  return data;
}

// ---- dates -----------------------------------------------------------------
const zone = () => state.config.settings.timeZone;
const fmt = (date, options) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: zone() });
const time = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: zone(), hour: '2-digit', minute: '2-digit' });
const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: zone(), weekday: 'short', day: 'numeric', month: 'short' });
const projectName = (id) => (id ? state.config.projects.find((p) => p.id === id)?.name ?? 'Unknown project' : 'No project');

// ---- today -----------------------------------------------------------------
function drawToday() {
  const l = state.live;
  $('hero').textContent = duration(l.work);
  const percent = Math.round(100 * l.work / l.goalMs);
  $('goal-text').textContent = `${percent}% of ${l.goalMs / 3600e3}h goal${l.leisure ? `, plus ${duration(l.leisure)} leisure` : ''}`;
  $('goal').setAttribute('aria-valuenow', Math.min(100, percent));
  $('goal').firstElementChild.style.width = `${Math.min(100, percent)}%`;
  $('session').className = `status${l.session ? ' on' : ''}`;
  $('session').textContent = l.session ? `In a session for ${duration(l.session.ms)}, since ${time(l.session.start)}` : 'Not active right now';
  const [h, m] = time(l.now).split(':').map(Number);
  timeline($('strip'), [{ title: 'Today', segments: named(l.segments) }], { rowHeight: 36, nowMin: h * 60 + m });
}
const named = (segments) => segments.map((s) => ({ ...s, projectName: s.project ? projectName(s.project) : undefined }));

// ---- report ----------------------------------------------------------------
function grouped(days) {
  if (days.length <= 31) return { unit: 'day', bars: days.map((d) => ({ ...d, label: fmt(d.date, days.length <= 7 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' }), title: fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' }) })) };
  const unit = days.length <= 190 ? 'week' : 'month';
  const groups = new Map();
  for (const d of days) {
    const key = unit === 'month' ? `${d.date.slice(0, 7)}-01` : addDays(d.date, -((new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7));
    const g = groups.get(key) ?? { work: 0, leisure: 0 };
    g.work += d.work; g.leisure += d.leisure;
    groups.set(key, g);
  }
  return { unit, bars: [...groups].map(([date, g]) => unit === 'month'
    ? { ...g, label: fmt(date, { month: 'short', year: '2-digit' }), title: fmt(date, { month: 'long', year: 'numeric' }) }
    : { ...g, label: fmt(date, { day: 'numeric', month: 'short' }), title: `Week of ${fmt(date, { day: 'numeric', month: 'long' })}` }) };
}
const table = (head, rows) => el('div', { className: 'scroll', tabIndex: 0 }, el('table', {},
  el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h, scope: 'col' })))),
  el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { textContent: c })))))));
const empty = (text) => el('p', { className: 'muted', textContent: text });

function drawReport() {
  const r = state.report;
  hideTip();
  const { summary: s, previous: p } = r;
  const tile = (label, value, now, before) => {
    const change = before ? Math.round(100 * (now - before) / before) : null;
    const delta = !p ? '' : change === null ? 'No earlier data to compare'
      : change === 0 ? 'Same as the period before' : `${change > 0 ? '↑' : '↓'} ${Math.abs(change)}% on the period before`;
    return el('div', {}, el('p', { className: 'label', textContent: label }), el('p', { className: 'value', textContent: value }), el('p', { className: 'delta', textContent: delta }));
  };
  $('tiles').replaceChildren(
    tile('Total', duration(s.total), s.total, p?.total), tile('Average per active day', duration(s.average), s.average, p?.average),
    tile('Active days', `${s.activeDays} of ${s.days}`, s.activeDays, p?.activeDays), tile('Longest session', duration(s.longest), s.longest, p?.longest));

  const { unit, bars } = grouped(r.days);
  const kind = filters.kind.value;
  for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.v === state.view);
  const recent = r.days.slice(-31);
  $('chart-title').textContent = state.view === 'timeline' ? 'When you were active' : `Hours per ${unit}`;
  $('chart-note').textContent = `${fmt(r.from, { day: 'numeric', month: 'short', year: 'numeric' })} to ${fmt(r.to, { day: 'numeric', month: 'short', year: 'numeric' })}`
    + (state.view === 'timeline' && recent.length < r.days.length ? ', latest 31 days shown' : '');
  $('legend').hidden = state.view === 'table';
  const box = $('chart');
  if (!r.days.length) box.replaceChildren(empty('No days match these filters.'));
  else if (state.view === 'totals') totals(box, bars, unit === 'day' && kind !== 'leisure' ? state.config.settings.goalHours * 3600e3 : null);
  else if (state.view === 'timeline') timeline(box, recent.reverse().map((d) => ({ label: fmt(d.date, { weekday: 'short', day: 'numeric' }), title: fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' }), segments: named(d.segments) })));
  else box.replaceChildren(table([unit[0].toUpperCase() + unit.slice(1), 'Work', 'Leisure', 'Total'], bars.toReversed().map((b) => [b.title, duration(b.work), duration(b.leisure), duration(b.work + b.leisure)])));

  const top = r.projects[0]?.ms;
  $('projects').replaceChildren(...(r.projects.length ? r.projects.map((x) => {
    const fill = el('i'); fill.style.width = `${100 * x.ms / top}%`;
    return el('div', { className: 'bar' }, el('p', {}, el('span', { textContent: projectName(x.id) }), el('span', { textContent: duration(x.ms) })), fill);
  }) : [empty('No work time in this period.')]));
  $('sessions').replaceChildren(r.sessions.length ? table(['Day', 'Time', 'Length'],
    r.sessions.map((x) => [day(x.start), `${time(x.start)} to ${time(x.end)}`, duration(x.end - x.start)])) : empty('No sessions in this period.'));
}

function query() {
  const q = new URLSearchParams();
  const now = today();
  if (state.range === 'custom') {
    const { from, to } = filters;
    if (!from.value || !to.value || from.value > to.value) return null;
    q.set('from', from.value); q.set('to', to.value);
  } else { q.set('from', state.range === 'all' ? 'all' : addDays(now, 1 - Number(state.range))); q.set('to', now); }
  for (const k of ['kind', 'days', 'project', 'device']) if (filters[k].value) q.set(k, filters[k].value);
  return q;
}

async function refresh() {
  for (const b of $('range').children) b.setAttribute('aria-pressed', b.dataset.v === state.range);
  $('custom').hidden = state.range !== 'custom';
  const q = query();
  const request = ++state.request;
  $('report').classList.add('loading');
  try {
    const [live, report] = await Promise.all([api('GET', '/api/live'), q && api('GET', `/api/report?${q}`)]);
    if (request !== state.request) return; // a newer filter choice is on its way
    state.live = live;
    if (report) state.report = report;
    $('offline').hidden = true;
    drawToday();
    if (state.report) drawReport();
  } catch (e) {
    if (e.status === 401) showLogin(); else if (request === state.request) $('offline').hidden = false;
  } finally { if (request === state.request) $('report').classList.remove('loading'); }
}

function options(select, first, items) {
  const value = select.value;
  select.replaceChildren(...[...first, ...items].map(([v, text]) => new Option(text, v)));
  if ([...select.options].some((o) => o.value === value)) select.value = value;
}
async function loadConfig() {
  const c = state.config = await api('GET', '/api/config');
  options(filters.project, [['', 'All projects'], ['none', 'No project']], c.projects.map((p) => [p.id, p.archived ? `${p.name} (archived)` : p.name]));
  options(filters.device, [['', 'All devices']], c.devices.map((d) => [d.id, d.name]));
  filters.project.hidden = !c.projects.length;
  filters.device.hidden = c.devices.length < 2;
  $('welcome').hidden = c.devices.length > 0;
  $('logout').hidden = !c.password;
  drawSettings();
}

// ---- settings --------------------------------------------------------------
function drawSettings() {
  const c = state.config;
  for (const [k, v] of Object.entries(c.settings)) $('general')[k].value = v;
  const button = (text, fn) => el('button', { type: 'button', className: 'link', textContent: text, onclick: () => change(fn) });
  const rename = (path, name) => button('Rename', async () => {
    const next = prompt('New name', name);
    if (next === null || next.trim() === name) return false;
    await api('PATCH', path, { name: next });
  });
  $('project-list').replaceChildren(...c.projects.map((p) => el('li', {}, el('span', { textContent: p.archived ? `${p.name} (archived)` : p.name }),
    rename(`/api/projects/${p.id}`, p.name), button(p.archived ? 'Restore' : 'Archive', () => api('PATCH', `/api/projects/${p.id}`, { archived: !p.archived })))));
  $('device-list').replaceChildren(...c.devices.map((d) => {
    const note = d.revokedAt ? 'Key revoked' : d.lastSeenAt ? `Last seen ${day(d.lastSeenAt)}, ${time(d.lastSeenAt)}` : 'Not connected yet';
    return el('li', {}, el('span', {}, d.name, el('br'), el('small', { className: 'muted', textContent: note })), rename(`/api/devices/${d.id}`, d.name),
      ...(d.revokedAt ? [] : [button('Revoke key', async () => {
        if (!confirm(`Revoke the key for ${d.name}? Its tracker stops reporting. Recorded time stays.`)) return false;
        await api('DELETE', `/api/devices/${d.id}`);
      })]));
  }));
}
async function change(fn, error = $('settings-error')) {
  error.textContent = '';
  try {
    if (await fn() === false) return false;
    await loadConfig();
    refresh();
    return true;
  } catch (e) {
    if (e.status === 401) { for (const d of document.querySelectorAll('dialog[open]')) d.close(); showLogin(); } else error.textContent = e.status ? e.message : "Can't reach the Daymark server. Nothing was changed.";
    return false;
  }
}
const openSettings = () => { $('settings-error').textContent = ''; $('saved').textContent = ''; $('new-key').hidden = true; drawSettings(); $('settings').showModal(); };

$('general').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  $('saved').textContent = '';
  if (await change(() => api('PUT', '/api/settings', { idleMinutes: Number(f.idleMinutes.value), goalHours: Number(f.goalHours.value), timeZone: f.timeZone.value }))) $('saved').textContent = 'Saved';
};
$('add-project').onsubmit = async (e) => { e.preventDefault(); const f = e.target; if (await change(() => api('POST', '/api/projects', { name: f.elements.name.value }))) f.reset(); };
const projectDialog = $('project-dialog');
const projectForm = projectDialog.querySelector('form');
$('new-project').onclick = () => {
  projectForm.reset();
  projectForm.querySelector('.error').textContent = '';
  projectDialog.showModal();
  projectForm.elements.name.focus();
};
projectForm.querySelector('button[type=button]').onclick = () => projectDialog.close();
let noticeTimer;
projectForm.onsubmit = async (e) => {
  e.preventDefault();
  const name = projectForm.elements.name.value.trim();
  const add = projectForm.querySelector('.primary');
  add.disabled = true; // a double click must not submit twice
  const ok = await change(() => api('POST', '/api/projects', { name }), projectForm.querySelector('.error'));
  add.disabled = false;
  if (!ok) return;
  projectDialog.close();
  $('project-added').textContent = `${name} is added. To track time on it, click the clock in the menu bar and choose it under Project. It can take a minute to show up there.`;
  $('project-added').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('project-added').hidden = true; }, 15e3);
};
$('add-device').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  let key;
  if (await change(async () => { ({ key } = await api('POST', '/api/devices', { name: f.elements.name.value })); })) {
    f.reset();
    $('new-key').hidden = false;
    $('new-key').querySelector('code').textContent = key;
    $('new-key').querySelector('button').textContent = 'Copy key';
  }
};
$('new-key').querySelector('button').onclick = async (e) => {
  try { await navigator.clipboard.writeText($('new-key').querySelector('code').textContent); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select the key and copy it'; }
};
$('open-settings').onclick = openSettings;
$('welcome-add').onclick = () => { openSettings(); $('add-device').elements.name.focus(); };
$('close-settings').onclick = () => $('settings').close();
$('zones').append(...Intl.supportedValuesOf('timeZone').map((z) => new Option(z, z)));

// ---- page controls ---------------------------------------------------------
$('range').onclick = (e) => {
  const v = e.target.dataset.v;
  if (!v) return;
  if (v === 'custom' && !filters.from.value) { filters.from.value = state.report?.from ?? today(); filters.to.value = today(); }
  state.range = v;
  refresh();
};
$('view').onclick = (e) => { if (e.target.dataset.v) { state.view = e.target.dataset.v; if (state.report) drawReport(); } };
filters.onchange = refresh;
filters.onsubmit = (e) => e.preventDefault();

const root = document.documentElement;
const isDark = () => (root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
const themeLabel = () => { $('theme').textContent = isDark() ? 'Light mode' : 'Dark mode'; };
if (localStorage.theme) root.dataset.theme = localStorage.theme;
$('theme').onclick = () => { localStorage.theme = root.dataset.theme = isDark() ? 'light' : 'dark'; themeLabel(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themeLabel);
themeLabel();

let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width && state.live) { width = innerWidth; drawToday(); if (state.report) drawReport(); } });

// ---- sign-in and start -----------------------------------------------------
function showLogin() { $('app').hidden = true; $('login').hidden = false; $('login').password.focus(); }
$('login').onsubmit = async (e) => {
  e.preventDefault();
  const error = $('login').querySelector('.error');
  error.textContent = '';
  try { await api('POST', '/api/login', { password: $('login').password.value }); $('login').reset(); await start(); } catch (err) { error.textContent = err.status ? err.message : "Can't reach the Daymark server."; }
};
$('logout').onclick = async () => { await api('POST', '/api/logout', {}).catch(() => {}); location.reload(); };

async function start() {
  try { await loadConfig(); } catch (e) {
    if (e.status === 401) return showLogin();
    $('app').hidden = false; $('offline').hidden = false;
    return setTimeout(start, 5000);
  }
  $('login').hidden = true;
  $('app').hidden = false;
  await refresh();
}
setInterval(() => { if (!document.hidden && !$('app').hidden && state.config) refresh(); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('app').hidden && state.config) refresh(); });
start();
