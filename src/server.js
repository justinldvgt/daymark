import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { live, report } from './reports.js';
import { isDate, isTimeZone } from './time.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/charts.js': ['charts.js', 'text/javascript'],
  '/grid.js': ['grid.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
const MAX_BODY = 1024 * 1024;
const LOGIN_DAYS = 30;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (message) => new HttpError(400, message);
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

async function readJson(req) {
  // Browsers cannot send this type cross-site without a CORS preflight, which
  // is never granted, so other websites cannot change anything here.
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON.');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    // Read a little past the limit so the client gets an answer, not a reset.
    if ((size += c.length) <= MAX_BODY) chunks.push(c);
    else if (size > 8 * MAX_BODY) break;
  }
  if (size > MAX_BODY) throw new HttpError(413, 'Request is too large.');
  let body;
  try { body = JSON.parse(Buffer.concat(chunks)); } catch { throw bad('Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Expected a JSON object.');
  return body;
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 40) throw bad('Use a name of 1 to 40 characters.');
  return name;
}

function cleanSettings(body) {
  const out = {};
  const number = (key, min, max, label) => {
    if (body[key] === undefined) return;
    if (typeof body[key] !== 'number' || !(body[key] >= min && body[key] <= max)) throw bad(`${label} must be between ${min} and ${max}.`);
    out[key] = body[key];
  };
  number('idleMinutes', 2, 240, 'Idle limit');
  number('goalHours', 0.5, 24, 'Daily goal');
  if (body.timeZone !== undefined) {
    if (!isTimeZone(body.timeZone)) throw bad('Unknown time zone.');
    out.timeZone = body.timeZone;
  }
  return out;
}

function cleanQuery(params) {
  const q = Object.fromEntries(['from', 'to', 'kind', 'project', 'device', 'days'].map((k) => [k, params.get(k) || undefined]));
  if (!isDate(q.to) || !(q.from === 'all' || isDate(q.from))) throw bad('from and to must be dates.');
  if (q.from !== 'all' && q.from > q.to) throw bad('The start date is after the end date.');
  if (q.from < '2000-01-01') throw bad('The start date is too early.');
  if (q.kind && !['work', 'leisure'].includes(q.kind)) throw bad('Unknown kind.');
  if (q.days && !['weekday', 'weekend'].includes(q.days)) throw bad('Unknown days filter.');
  return q;
}

export function createApp(store, { password = '', now = Date.now } = {}) {
  let failures = [];

  const sign = (expires) => createHmac('sha256', store.secret() + password).update(String(expires)).digest('base64url');
  const loggedIn = (req) => {
    if (!password) return true;
    const [, expires, mac] = /(?:^|;\s*)daymark=(\d+)\.([\w-]+)/.exec(req.headers.cookie ?? '') ?? [];
    return !!mac && Number(expires) > now() && same(mac, sign(expires));
  };
  const cookie = (req, value, age) =>
    `daymark=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  function device(req) {
    const key = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const found = key && store.deviceForKey(key);
    if (!found) throw new HttpError(401, 'Unknown or revoked device key.');
    store.seen(found.id, now());
    return found;
  }

  function uniqueProject(fn) {
    try { return fn(); } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'An active project already has that name.');
      throw e;
    }
  }
  const found = (ok) => { if (!ok) throw new HttpError(404, 'Not found.'); return { ok: true }; };

  const trackerRoutes = {
    'GET /api/tracker': (req) => {
      const d = device(req);
      const l = live(store, now());
      return { device: d.name, workMs: l.work, leisureMs: l.leisure, active: !!l.session,
        projects: store.projects().filter((p) => !p.archived).map(({ id, name }) => ({ id, name })) };
    },
    'POST /api/events': async (req) => {
      const d = device(req);
      const { events } = await readJson(req);
      if (!Array.isArray(events) || events.length > 5000) throw bad('events must be a list of at most 5000.');
      // Unusable events are dropped and reported, never refused, so that one
      // cannot block a tracker's offline queue.
      const good = events.filter((e) => Number.isSafeInteger(e?.t) && e.t > 946684800000 && e.t <= now() + 300e3
        && ['auto', 'work', 'leisure'].includes(e.mode));
      const accepted = store.addEvents(d.id, good);
      return { accepted, duplicates: good.length - accepted, rejected: events.length - good.length };
    },
  };

  const routes = {
    'GET /api/live': () => live(store, now()),
    'GET /api/report': (req, url) => report(store, cleanQuery(url.searchParams), now()),
    'GET /api/config': () => ({ settings: store.settings(), devices: store.devices(), projects: store.projects(), password: !!password }),
    'PUT /api/settings': async (req) => { store.updateSettings(cleanSettings(await readJson(req))); return store.settings(); },
    'POST /api/devices': async (req) => store.addDevice(cleanName((await readJson(req)).name), now()),
    'PATCH /api/devices/:id': async (req, url, id) => found(store.renameDevice(id, cleanName((await readJson(req)).name))),
    'DELETE /api/devices/:id': (req, url, id) => found(store.revokeDevice(id, now())),
    'POST /api/projects': async (req) => { const name = cleanName((await readJson(req)).name); return uniqueProject(() => store.addProject(name, now())); },
    'PATCH /api/projects/:id': async (req, url, id) => {
      const body = await readJson(req);
      if (body.archived !== undefined && typeof body.archived !== 'boolean') throw bad('archived must be true or false.');
      const patch = { name: body.name === undefined ? undefined : cleanName(body.name), archived: body.archived };
      return found(uniqueProject(() => store.updateProject(id, patch, now())));
    },
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    // Without a password only this computer may connect; checking the name too
    // stops a website from pointing its own domain at 127.0.0.1.
    if (!password && !LOOPBACK.test(req.headers.host ?? '')) throw new HttpError(403, 'Open this at localhost, or set a password.');

    const file = req.method === 'GET' && Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (file) {
      res.setHeader('Content-Type', `${file[1]}; charset=utf-8`);
      res.setHeader('Cache-Control', 'no-cache');
      return res.end(readFileSync(new URL(file[0], PUBLIC)));
    }

    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    const exact = `${req.method} ${url.pathname}`;
    if (Object.hasOwn(trackerRoutes, exact)) return json(await trackerRoutes[exact](req));

    if (exact === 'POST /api/login') {
      const { password: given } = await readJson(req);
      failures = failures.filter((t) => t > now() - 15 * 60e3);
      if (failures.length >= 10) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
      if (!password || typeof given !== 'string' || !same(given, password)) { failures.push(now()); throw new HttpError(401, 'Wrong password.'); }
      const expires = now() + LOGIN_DAYS * 864e5;
      res.setHeader('Set-Cookie', cookie(req, `${expires}.${sign(expires)}`, LOGIN_DAYS * 86400));
      return json({ ok: true });
    }
    if (exact === 'POST /api/logout') { res.setHeader('Set-Cookie', cookie(req, '', 0)); return json({ ok: true }); }

    const [, base, id] = /^(\/api\/\w+)(?:\/([\w-]+))?$/.exec(url.pathname) ?? [];
    const name = `${req.method} ${base}${id ? '/:id' : ''}`;
    if (!Object.hasOwn(routes, name)) throw new HttpError(404, 'Not found.');
    if (!loggedIn(req)) throw new HttpError(401, 'Please sign in.');
    return json(await routes[name](req, url, id));
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!e.status) console.error(e);
      if (res.headersSent) return res.destroy();
      res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(e.status === 413 && { Connection: 'close' }) });
      res.end(JSON.stringify({ error: e.status ? e.message : 'Something went wrong.' }));
    });
  });
}
