import { DEFAULTS, firstNext } from './nudge.js';
const ready = new WeakSet();
export async function init(db) {
  if (ready.has(db)) return;
  await db.batch([
    `CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, t TEXT NOT NULL, kind TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', at INTEGER, next INTEGER, step INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, asked INTEGER, created INTEGER NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS items_next ON items (next)`,
    `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, t TEXT NOT NULL, ts INTEGER NOT NULL)`,
  ].map(q => db.prepare(q)));
  ready.add(db);
}
export const run = (db, q, ...a) => db.prepare(q).bind(...a).run();
export const all = async (db, q, ...a) => (await db.prepare(q).bind(...a).all()).results;
export const get = (db, q, ...a) => db.prepare(q).bind(...a).first();
export const kvGet = async (db, k) => { const r = await get(db, 'SELECT v FROM kv WHERE k=?', k); return r ? JSON.parse(r.v) : null; };
export const kvSet = (db, k, v) => run(db, 'INSERT INTO kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v));
export const kvDel = (db, k) => run(db, 'DELETE FROM kv WHERE k=?', k);
export const settings = async db => ({ ...DEFAULTS, ...await kvGet(db, 'settings') });
export const items = async db => (await all(db, 'SELECT * FROM items ORDER BY created')).map(i => ({ ...i, done: !!i.done }));
export const item = async (db, id) => { const i = await get(db, 'SELECT * FROM items WHERE id=?', id); return i && { ...i, done: !!i.done }; };

export class Bad extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const KINDS = ['task', 'gym', 'course'];
/** Create or change an item. Only the fields given are changed. */
export async function saveItem(db, id, f, now = Date.now()) {
  if (!/^[\w-]{1,64}$/.test(id)) throw new Bad('Bad item id.');
  const old = await item(db, id), s = await settings(db);
  const i = { id, t: '', kind: 'task', link: '', at: null, step: 0, done: false, asked: null, next: null, created: now, ...old };
  if (f.t !== undefined) i.t = String(f.t).trim().slice(0, 300);
  if (!i.t) throw new Bad('It needs a title.');
  if (f.kind !== undefined) { if (!KINDS.includes(f.kind)) throw new Bad('Unknown type.'); i.kind = f.kind; }
  if (f.link !== undefined) { if (f.link && !/^https?:\/\/\S+$/i.test(f.link)) throw new Bad('Links must start with http:// or https://'); i.link = String(f.link).slice(0, 2000); }
  if (f.at !== undefined) { if (f.at !== null && !Number.isSafeInteger(f.at)) throw new Bad('Bad date.'); i.at = f.at; }
  if (f.done !== undefined) i.done = !!f.done;
  if (!old || i.at !== old.at || i.done !== old.done) {
    if (!old || i.at !== old.at) i.step = 0;
    i.asked = null; i.next = firstNext(i, now, s);
  }
  await run(db, `INSERT INTO items (id,t,kind,link,at,next,step,done,asked,created) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET t=excluded.t,kind=excluded.kind,link=excluded.link,at=excluded.at,next=excluded.next,step=excluded.step,done=excluded.done,asked=excluded.asked`,
    i.id, i.t, i.kind, i.link, i.at, i.next, i.step, +i.done, i.asked, i.created);
  return i;
}
/** Answer to a reminder: done, or later. */
export async function act(db, id, a, now = Date.now()) {
  const i = await item(db, id);
  if (!i) throw new Bad('That item no longer exists.', 404);
  if (a === 'done') return saveItem(db, id, { done: true }, now);
  if (a !== 'later') throw new Bad('Unknown answer.');
  if (i.done) return i;
  // Undated notes already have their next nudge booked. Dated ones snooze for an hour.
  const next = i.at == null ? i.next : now + 36e5;
  await run(db, 'UPDATE items SET asked=NULL, next=? WHERE id=?', next, id);
  return { ...i, asked: null, next };
}
export async function saveSettings(db, f, now = Date.now(), validTz) {
  const s = await settings(db), clock = /^([01]\d|2[0-3]):[0-5]\d$/, old = JSON.stringify(s);
  if (f.tz !== undefined) { if (!validTz(f.tz)) throw new Bad('Unknown time zone.'); s.tz = f.tz; }
  if (f.time !== undefined) { if (!clock.test(f.time)) throw new Bad('Bad time.'); s.time = f.time; }
  if (f.brief !== undefined) { if (f.brief !== '' && !clock.test(f.brief)) throw new Bad('Bad time.'); s.brief = f.brief; }
  if (f.pace !== undefined) { if (!['gentle', 'steady', 'daily'].includes(f.pace)) throw new Bad('Unknown pace.'); s.pace = f.pace; }
  if (JSON.stringify(s) === old) return s;
  await kvSet(db, 'settings', s);
  if (f.time !== undefined || f.pace !== undefined || f.tz !== undefined)
    for (const i of await items(db)) if (i.at == null && !i.done) await run(db, 'UPDATE items SET next=? WHERE id=?', firstNext(i, now, s), i.id);
  return s;
}
