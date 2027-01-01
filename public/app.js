import { curve, duration, el, hideTip, hours, shade, timeline, tipOpen, weekGrid } from './charts.js';
import { busiest, hourGrid } from './grid.js';

const $ = (id) => document.getElementById(id);
const filters = $('filters');
const state = { range: '7', view: 'totals', config: null, report: null, live: null, request: 0, allSessions: false };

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
  const left = l.goalMs - l.work;
  const goal = `${l.goalMs / 3600e3}h goal`;
  $('today-total').textContent = `${duration(l.work)} today`;
  $('goal-text').textContent = (left > 0 ? `${duration(left)} left of your ${goal}` : `You've reached your ${goal}`)
    + (l.leisure ? `, plus ${duration(l.leisure)} of leisure` : '');
  const percent = Math.min(100, Math.round(100 * l.work / l.goalMs));
  $('goal').setAttribute('aria-valuenow', percent);
  $('goal').firstElementChild.style.width = `${percent}%`;

  const last = l.session && l.segments.at(-1);
  $('session').className = `status${last ? ' on' : ''}`;
  $('session').textContent = last ? `Active for ${duration(l.session.ms)}` : 'Not active right now';
  $('session-note').textContent = !last ? 'Tracking continues when you use your computer'
    : `Since ${time(l.session.start)}, ${last.kind === 'leisure' ? 'counting as leisure' : last.project ? `on ${projectName(last.project)}` : 'counting as work'}`;
}
const minuteOfDay = (ms) => { const [h, m] = time(ms).split(':').map(Number); return h * 60 + m; };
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
const table = (head, rows) => el('table', {},
  el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h, scope: 'col' })))),
  el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { textContent: c }))))));
const empty = (text) => el('p', { className: 'muted', textContent: text });

const span = (from, to) => {
  const full = { day: 'numeric', month: 'short', year: 'numeric' };
  return from === to ? fmt(from, full) : `${fmt(from, from.slice(0, 4) === to.slice(0, 4) ? { day: 'numeric', month: 'short' } : full)} to ${fmt(to, full)}`;
};

function drawStats(r) {
  const { summary: s, previous: p } = r;
  const stat = (label, value, now, before) => {
    const change = before ? Math.round(100 * (now - before) / before) : 0;
    return el('div', {}, el('dt', { textContent: label }), el('dd', { className: 'value', textContent: value }),
      ...(before ? [el('dd', { className: 'muted', textContent: change ? `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'}` : 'No change' })] : []));
  };
  $('stats').replaceChildren(
    stat(filters.kind.value || filters.project.value ? 'Total' : 'Work and leisure', duration(s.total), s.total, p?.total), stat('Average active day', duration(s.average), s.average, p?.average),
    stat('Longest session', duration(s.longest), s.longest, p?.longest), stat('Active days', `${s.activeDays} of ${s.days}`));
  const length = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1;
  $('compare').textContent = !p?.total ? ''
    : length === 1 && r.to === today() ? 'Compared with yesterday up to this time'
      : `Compared with ${span(addDays(r.from, -length), addDays(r.to, -length))}`;
}

function drawProjects(r) {
  const chosen = filters.project.value;
  const total = r.projects.reduce((n, x) => n + x.ms, 0);
  // Without filters, projects that have no time yet are listed too, so a new one shows up.
  const unused = activeFilters() ? [] : state.config.projects.filter((p) => !p.archived && !r.projects.some((x) => x.id === p.id)).map((p) => ({ id: p.id, ms: 0 }));
  const focused = document.activeElement?.dataset.project;
  const rows = [...r.projects, ...unused].map((x) => {
    const id = x.id ?? 'none';
    const time = el('span', { className: 'time', textContent: duration(x.ms) });
    if (x.ms && !chosen) time.append(el('small', { textContent: `${Math.round(100 * x.ms / total)}%` }));
    const row = el('button', { type: 'button', className: `project${x.ms ? '' : ' none'}`, title: chosen ? 'Show all projects' : 'Show only this project' },
      el('span', {}, el('b', { textContent: projectName(x.id) }), time));
    if (x.ms) { const fill = el('i'); fill.style.width = `${100 * x.ms / r.projects[0].ms}%`; row.append(fill); }
    row.dataset.project = id;
    row.setAttribute('aria-pressed', chosen === id);
    row.onclick = () => { filters.project.value = chosen === id ? '' : id; refresh(); };
    return row;
  });
  $('projects').replaceChildren(...(rows.length ? rows : [empty('No work time in this period.')]));
  if (chosen) $('projects').append(el('button', { type: 'button', className: 'link', textContent: 'Show all projects', onclick: () => { filters.project.value = ''; refresh(); } }));
  if (focused) [...$('projects').children].find((n) => n.dataset.project === focused)?.focus({ preventScroll: true });
}

function drawSessions(r) {
  if (!r.sessions.length) return $('sessions').replaceChildren(empty('No sessions in this period.'));
  const shown = state.allSessions ? r.sessions : r.sessions.slice(0, 8);
  const nodes = [];
  let current;
  for (const x of shown) {
    const date = day(x.start);
    if (date !== current) nodes.push(el('h3', { className: 'day', textContent: current = date }));
    const work = x.projects.length ? x.projects.map(projectName) : x.work ? ['Work'] : [];
    const what = [...work, ...(x.leisure ? ['Leisure'] : [])].join(', ');
    nodes.push(el('div', { className: 'session' }, el('span', { textContent: `${time(x.start)} to ${time(x.end)}` }), el('span', { textContent: what }), el('span', { textContent: duration(x.end - x.start) })));
  }
  if (r.sessions.length > 8) nodes.push(el('button', { type: 'button', className: 'more soft', textContent: state.allSessions ? 'Show fewer' : `Show the last ${r.sessions.length}`,
    onclick: () => { state.allSessions = !state.allSessions; drawSessions(state.report); $('sessions').querySelector('.more').focus({ preventScroll: true }); } }));
  $('sessions').replaceChildren(...nodes);
}

function drawReport() {
  const r = state.report;
  hideTip();
  drawStats(r);
  drawProjects(r);
  drawSessions(r);

  const { unit, bars } = grouped(r.days);
  const leisure = filters.kind.value === 'leisure';
  const kind = leisure ? 'leisure' : 'work';
  const project = filters.project.value;
  const now = today();
  const period = r.from === r.to ? (r.to === now ? 'today' : `on ${span(r.from, r.to)}`) : state.range === 'all' ? 'all time' : state.range === 'custom' ? span(r.from, r.to) : `last ${state.range} days`;
  const what = leisure ? 'Leisure' : project && project !== 'none' ? projectName(project) : project ? 'Work without a project' : 'Work';
  $('hero-title').textContent = `${what}${period === 'today' || period.startsWith('on ') ? ' ' : ', '}${period}`;
  $('hero').textContent = duration(r.days.reduce((n, d) => n + d[kind], 0));

  // One day has no curve, so it is shown as a timeline.
  const single = r.from === r.to;
  const view = single && state.view === 'totals' ? 'timeline' : state.view;
  for (const b of $('view').children) { b.hidden = single && b.dataset.v === 'totals'; b.setAttribute('aria-pressed', b.dataset.v === view); }
  const recent = r.days.slice(-31);
  $('chart-title').textContent = view === 'timeline' ? (recent.length < r.days.length ? 'Latest 31 days' : 'Active times') : `Hours per ${unit}`;
  for (const k of document.querySelectorAll('.key')) k.hidden = view === 'table';
  const box = $('chart');
  const spoken = (d) => fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' });
  if (!r.days.length) box.replaceChildren(empty('No days match these filters.'));
  else if (view === 'totals') curve(box, bars, { goalMs: unit === 'day' && !leisure ? state.config.settings.goalHours * 3600e3 : null,
    kinds: filters.kind.value ? [kind] : project ? ['work'] : ['work', 'leisure'], current: r.days.at(-1).date === now });
  else if (view === 'timeline' && single) {
    const { segments } = r.days[0];
    const nowMin = r.to === now ? minuteOfDay(state.live.now) : undefined;
    timeline(box, [{ title: period === 'today' ? 'Today' : spoken(r.days[0]), segments: named(segments) }], { rowHeight: 56, barHeight: 36, nowMin,
      span: hours(segments, nowMin === undefined ? [480, 1080] : [Math.min(480, nowMin), Math.max(1080, Math.min(1440, nowMin + 30))]) });
  } else if (view === 'timeline') timeline(box, recent.reverse().map((d) => ({ label: fmt(d.date, { weekday: 'short', day: 'numeric' }), title: spoken(d), segments: named(d.segments) })),
    { span: hours(recent.flatMap((d) => d.segments), undefined, 3) });
  else box.replaceChildren(table([unit[0].toUpperCase() + unit.slice(1), 'Work', 'Leisure', 'Total'], bars.toReversed().map((b) => [b.title, duration(b.work), duration(b.leisure), duration(b.work + b.leisure)])));
  // For a single day both would only repeat what is already on the page.
  $('today-total').hidden = period === 'today' && !leisure && !activeFilters();
  $('week-panel').hidden = single;
  if (!single) drawWeek(r, kind, now);
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
function drawWeek(r, kind, now) {
  const grid = hourGrid(r.days, kind, now, minuteOfDay(state.live.now));
  const top = busiest(grid);
  const clock = (h) => `${String(h).padStart(2, '0')}:00`;
  $('week-title').textContent = kind === 'leisure' ? 'When you have leisure time' : 'When you work';
  $('week-scale').hidden = !top;
  const note = top ? `Busiest: ${WEEKDAYS[top.row]}, ${clock(top.hour)} to ${clock(top.hour + 1)}, ${duration(top.minutes * 60e3)} on average` : '';
  $('week-note').textContent = note;
  if (!top) return $('week').replaceChildren(empty(`No ${kind === 'leisure' ? 'leisure' : 'work'} time in this period.`));
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => grid.some((row) => row[h] >= 0.5));
  const rows = WEEKDAYS.map((title, i) => ({ title, label: title.slice(0, 3), minutes: grid[i] }))
    .filter((_, i) => !filters.days.value || (i > 4) === (filters.days.value === 'weekend'));
  weekGrid($('week'), rows, [Math.min(8, used[0] ?? 8), Math.max(18, (used.at(-1) ?? 0) + 1)], `Average ${kind} time per weekday and hour. ${note}`);
}

const FILTERS = ['kind', 'days', 'project', 'device'];
const activeFilters = () => FILTERS.filter((k) => filters[k].value).length;
function drawFilters() {
  const n = activeFilters();
  for (const b of $('range').children) b.setAttribute('aria-pressed', b.dataset.v === state.range);
  $('custom').hidden = state.range !== 'custom';
  $('custom-error').textContent = state.range === 'custom' && filters.from.value > filters.to.value && filters.to.value ? 'The start date is after the end date.' : '';
  $('filter-toggle').textContent = n ? `Filter (${n} on)` : 'Filter';
  $('filter-toggle').setAttribute('aria-expanded', !$('filter-row').hidden);
  $('clear-filters').disabled = !n;
}

function query() {
  const q = new URLSearchParams();
  const now = today();
  if (state.range === 'custom') {
    const { from, to } = filters;
    if (!from.value || !to.value || from.value > to.value) return null;
    q.set('from', from.value); q.set('to', to.value);
  } else { q.set('from', state.range === 'all' ? 'all' : addDays(now, 1 - Number(state.range))); q.set('to', now); }
  for (const k of FILTERS) if (filters[k].value) q.set(k, filters[k].value);
  return q;
}

/** quiet: an automatic update, which must not disturb someone reading. */
async function refresh(quiet = false) {
  drawFilters();
  const q = query();
  const request = ++state.request;
  if (!quiet && state.report) $('report').classList.add('loading');
  try {
    const [live, report] = await Promise.all([api('GET', '/api/live'), q && api('GET', `/api/report?${q}`)]);
    if (request !== state.request) return; // a newer filter choice is on its way
    state.live = live;
    if (report) state.report = report;
    $('offline').hidden = true;
    if (quiet && tipOpen()) return;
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
  filters.project.parentElement.hidden = !c.projects.length;
  filters.device.parentElement.hidden = c.devices.length < 2;
  const fresh = !c.devices.length;
  $('welcome').hidden = !fresh;
  $('report').hidden = fresh;
  $('logout').hidden = !c.password;
  drawSettings();
}

// ---- settings --------------------------------------------------------------
function drawSettings() {
  const c = state.config;
  for (const [k, v] of Object.entries(c.settings)) $('general')[k].value = v;
  const button = (text, onclick, className = 'link') => el('button', { type: 'button', className, textContent: text, onclick });
  const act = (text, fn) => button(text, () => change(fn));
  // Renaming and confirming happen in the row itself.
  const rename = (path, name) => button('Rename', (e) => {
    const input = el('input', { value: name, maxLength: 40, required: true, ariaLabel: `New name for ${name}` });
    const form = el('form', {}, input, el('button', { className: 'primary', textContent: 'Save' }), button('Cancel', drawSettings, ''));
    form.onsubmit = (ev) => { ev.preventDefault(); change(() => api('PATCH', path, { name: input.value })); };
    form.onkeydown = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); drawSettings(); } };
    e.target.closest('li').replaceChildren(form);
    input.select();
  });
  $('project-list').replaceChildren(...c.projects.map((p) => el('li', {}, el('span', { textContent: p.archived ? `${p.name} (archived)` : p.name }),
    rename(`/api/projects/${p.id}`, p.name), act(p.archived ? 'Restore' : 'Archive', () => api('PATCH', `/api/projects/${p.id}`, { archived: !p.archived })))));
  $('device-list').replaceChildren(...c.devices.map((d) => {
    const note = d.revokedAt ? 'Key revoked' : d.lastSeenAt ? `Last seen ${day(d.lastSeenAt)}, ${time(d.lastSeenAt)}` : 'Not connected yet';
    const revoke = button('Revoke key', (e) => {
      const li = e.target.closest('li');
      li.className = 'ask';
      li.replaceChildren(el('span', { textContent: `Revoke the key for ${d.name}? Its tracker stops reporting. Recorded time stays.` }),
        button('Revoke key', () => change(() => api('DELETE', `/api/devices/${d.id}`)), 'danger'), button('Keep it', drawSettings, ''));
      li.lastElementChild.focus();
    }, 'link remove');
    return el('li', {}, el('span', {}, d.name, el('small', { className: 'muted', textContent: note })), rename(`/api/devices/${d.id}`, d.name), ...(d.revokedAt ? [] : [revoke]));
  }));
}
async function change(fn, error = $('settings-error')) {
  error.textContent = '';
  try {
    await fn();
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
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 9e3);
}
projectForm.onsubmit = async (e) => {
  e.preventDefault();
  const name = projectForm.elements.name.value.trim();
  const add = projectForm.querySelector('.primary');
  add.disabled = true; // a double click must not submit twice
  const ok = await change(() => api('POST', '/api/projects', { name }), projectForm.querySelector('.error'));
  add.disabled = false;
  if (!ok) return;
  projectDialog.close();
  toast(`${name} added. To track time on it, click Daymark in the menu bar (Mac) or right-click it in the taskbar (Windows), then choose it under Project.`);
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
filters.onchange = () => refresh();
$('filter-toggle').onclick = () => { $('filter-row').hidden = !$('filter-row').hidden; drawFilters(); };
$('clear-filters').onclick = () => { for (const k of FILTERS) filters[k].value = ''; $('filter-toggle').focus(); refresh(); };
filters.onsubmit = (e) => e.preventDefault();

[...$('week-scale').children].forEach((n, i) => { n.style.opacity = shade(i); });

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
setInterval(() => { if (!document.hidden && !$('app').hidden && state.config) refresh(true); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('app').hidden && state.config) refresh(true); });
start();
