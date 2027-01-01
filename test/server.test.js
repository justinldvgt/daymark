import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { dayStart } from '../src/time.js';

const H = 3600e3;
const zone = 'Europe/Berlin';
const noon = dayStart('2026-06-17', zone) + 12 * H; // a Wednesday

async function start(t, options = {}) {
  const store = new Store(':memory:');
  store.updateSettings({ timeZone: zone });
  const server = createApp(store, { now: () => noon, ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); store.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  return { store, call, base, port: server.address().port };
}
const events = (from, to, o) => { const r = []; for (let t = from; t <= to; t += 30e3) r.push({ t, mode: 'auto', project: null, ...o }); return r; };
const bearer = (key) => ({ Authorization: `Bearer ${key}` });

test('device to dashboard, end to end', async (t) => {
  const { call } = await start(t);
  const { body: device } = await call('POST', '/api/devices', { name: 'Mac' });
  const { body: project } = await call('POST', '/api/projects', { name: 'Site' });
  const batch = { events: events(noon - 2 * H, noon, { project: project.id }) };
  assert.deepEqual((await call('POST', '/api/events', batch, bearer(device.key))).body, { accepted: 241, duplicates: 0, rejected: 0 });
  assert.deepEqual((await call('POST', '/api/events', batch, bearer(device.key))).body, { accepted: 0, duplicates: 241, rejected: 0 });

  const live = (await call('GET', '/api/live')).body;
  assert.equal(live.work, 2 * H);
  assert.equal(live.session.ms, 2 * H);

  const r = (await call('GET', '/api/report?from=2026-06-11&to=2026-06-17')).body;
  assert.equal(r.days.length, 7);
  assert.deepEqual(r.summary, { total: 2 * H, activeDays: 1, average: 2 * H, longest: 2 * H, days: 7 });
  assert.deepEqual(r.projects, [{ id: project.id, ms: 2 * H }]);
  const total = async (q) => (await call('GET', `/api/report?from=all&to=2026-06-17&${q}`)).body.summary.total;
  assert.equal(await total('kind=leisure'), 0);
  assert.equal(await total('project=none'), 0);
  assert.equal(await total(`project=${project.id}&days=weekday&device=${device.id}`), 2 * H);

  const tracker = (await call('GET', '/api/tracker', null, bearer(device.key))).body;
  assert.deepEqual([tracker.workMs, tracker.active, tracker.projects.length], [2 * H, true, 1]);
});

test('bad events are dropped without blocking good ones', async (t) => {
  const { call, store } = await start(t);
  const { key } = store.addDevice('Mac');
  const list = [{ t: noon, mode: 'auto' }, { t: noon + H, mode: 'auto' }, { t: 'x', mode: 'auto' }, { t: noon - 1, mode: 'nap' }, null];
  assert.deepEqual((await call('POST', '/api/events', { events: list }, bearer(key))).body, { accepted: 1, duplicates: 0, rejected: 4 });
});

test('a revoked key stops working and history stays', async (t) => {
  const { call, store } = await start(t);
  const d = store.addDevice('Mac');
  await call('POST', '/api/events', { events: events(noon - H, noon) }, bearer(d.key));
  assert.equal((await call('DELETE', `/api/devices/${d.id}`)).status, 200);
  assert.equal((await call('POST', '/api/events', { events: [] }, bearer(d.key))).status, 401);
  assert.equal((await call('GET', '/api/live')).body.work, H);
  assert.ok(!JSON.stringify((await call('GET', '/api/config')).body).includes('dm_'));
});

test('a part day is compared with the same part of the day before', async (t) => {
  const { call, store } = await start(t);
  const d = store.addDevice('Mac');
  store.addEvents(d.id, [...events(noon - 25 * H, noon - 20 * H), ...events(noon - H, noon)]);
  const r = (await call('GET', '/api/report?from=2026-06-17&to=2026-06-17')).body;
  assert.equal(r.summary.total, H);
  assert.equal(r.previous.total, H);
});

test('changing the idle limit recalculates history', async (t) => {
  const { call, store } = await start(t);
  const d = store.addDevice('Mac');
  store.addEvents(d.id, [...events(noon - 5 * H, noon - 4 * H), ...events(noon - 3.25 * H, noon - 3 * H)]);
  const total = async () => (await call('GET', '/api/live')).body.work / H;
  assert.equal(await total(), 1.25);
  await call('PUT', '/api/settings', { idleMinutes: 60 });
  assert.equal(await total(), 2);
});

test('input is validated', async (t) => {
  const { call, base } = await start(t);
  for (const q of ['', 'from=2026-06-18&to=2026-06-17', 'from=2026-02-30&to=2026-06-17', 'from=0001-01-01&to=2026-06-17', 'from=all&to=2026-06-17&kind=x'])
    assert.equal((await call('GET', `/api/report?${q}`)).status, 400, q);
  for (const s of [{ idleMinutes: 0 }, { goalHours: '8' }, { timeZone: 'Mars/Base' }]) assert.equal((await call('PUT', '/api/settings', s)).status, 400);
  assert.equal((await call('POST', '/api/projects', { name: 'One' })).status, 200);
  assert.equal((await call('POST', '/api/projects', { name: 'one' })).status, 409);
  assert.equal((await call('PATCH', '/api/projects/nope', { archived: true })).status, 404);
  assert.equal((await fetch(`${base}/api/projects`, { method: 'POST', body: '{"name":"x"}' })).status, 415);
  assert.equal((await call('GET', '/../src/main.js')).status, 404);
  assert.equal((await call('POST', '/api/projects', { name: 'x'.repeat(2e6) })).status, 413);
});

test('without a password, other host names are refused', async (t) => {
  const { port } = await start(t);
  const status = await new Promise((r) => request({ port, host: '127.0.0.1', path: '/api/live', headers: { Host: 'evil.example' } }, (res) => { res.resume(); r(res.statusCode); }).end());
  assert.equal(status, 403);
});

test('with a password, the dashboard needs a login and guessing is limited', async (t) => {
  const { call } = await start(t, { password: 'correct horse' });
  assert.equal((await call('GET', '/api/live')).status, 401);
  const ok = await call('POST', '/api/login', { password: 'correct horse' });
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/api/live', null, { Cookie: cookie })).status, 200);
  assert.equal((await call('GET', '/api/live', null, { Cookie: cookie.replace(/=\d/, '=9') })).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/api/login', { password: 'no' })).status, 401);
  assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 429);
});
