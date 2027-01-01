import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hash = (s) => createHash('sha256').update(s).digest('hex');

export const DEFAULTS = {
  idleMinutes: 30,
  goalHours: 8,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
};

export class Store {
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER);
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, archived_at INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS projects_name ON projects (lower(name)) WHERE archived_at IS NULL;
      CREATE TABLE IF NOT EXISTS events (
        device_id TEXT NOT NULL REFERENCES devices(id), t INTEGER NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('auto','work','leisure')),
        project_id TEXT REFERENCES projects(id),
        PRIMARY KEY (device_id, t)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS events_t ON events (t);
    `);
  }

  close() { this.db.close(); }

  #get(key) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row && JSON.parse(row.value);
  }
  #set(key, value) {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  settings() {
    return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, this.#get(k) ?? v]));
  }
  updateSettings(patch) { for (const [k, v] of Object.entries(patch)) this.#set(k, v); }

  /** Random key for signing login cookies, created on first use. */
  secret() {
    let s = this.#get('cookieSecret');
    if (!s) this.#set('cookieSecret', s = randomBytes(32).toString('hex'));
    return s;
  }

  devices() {
    return this.db.prepare(`SELECT id, name, created_at AS createdAt, last_seen_at AS lastSeenAt,
      revoked_at AS revokedAt FROM devices ORDER BY created_at, id`).all();
  }
  addDevice(name, now = Date.now()) {
    const id = randomUUID();
    const key = `dm_${randomBytes(24).toString('base64url')}`;
    this.db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, NULL, NULL)').run(id, name, hash(key), now);
    return { id, name, key };
  }
  renameDevice(id, name) { return this.db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(name, id).changes > 0; }
  revokeDevice(id, now = Date.now()) {
    return this.db.prepare('UPDATE devices SET revoked_at = coalesce(revoked_at, ?) WHERE id = ?').run(now, id).changes > 0;
  }
  deviceForKey(key) {
    return this.db.prepare('SELECT id, name FROM devices WHERE key_hash = ? AND revoked_at IS NULL').get(hash(key));
  }
  seen(id, now) { this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, id); }

  projects() {
    return this.db.prepare(`SELECT id, name, archived_at IS NOT NULL AS archived FROM projects
      ORDER BY archived, lower(name)`).all().map((p) => ({ ...p, archived: !!p.archived }));
  }
  addProject(name, now = Date.now()) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO projects VALUES (?, ?, ?, NULL)').run(id, name, now);
    return { id, name, archived: false };
  }
  updateProject(id, { name, archived }, now = Date.now()) {
    return this.db.prepare(`UPDATE projects SET name = coalesce(?, name),
      archived_at = CASE ? WHEN 1 THEN coalesce(archived_at, ?) WHEN 0 THEN NULL ELSE archived_at END WHERE id = ?`)
      .run(name ?? null, archived === undefined ? null : Number(archived), now, id).changes > 0;
  }

  /** Stores events once each; resending a batch is harmless. */
  addEvents(deviceId, events) {
    const known = new Set(this.projects().map((p) => p.id));
    const insert = this.db.prepare('INSERT OR IGNORE INTO events VALUES (?, ?, ?, ?)');
    let accepted = 0;
    this.db.exec('BEGIN');
    try {
      for (const e of events)
        accepted += Number(insert.run(deviceId, e.t, e.mode, known.has(e.project) ? e.project : null).changes);
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    return accepted;
  }
  events(start, end, device) {
    return this.db.prepare(`SELECT device_id AS device, t, mode, project_id AS project FROM events
      WHERE t >= ? AND t < ? ${device ? 'AND device_id = ?' : ''} ORDER BY t`).all(...[start, end, device].filter((x) => x != null));
  }
  firstEvent() { return this.db.prepare('SELECT min(t) AS t FROM events').get().t; }
}
