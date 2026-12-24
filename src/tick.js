// Runs every minute: sends due reminders and the morning summary.
import { all, run, settings, kvGet, kvSet, items } from './db.js';
import { afterFire } from './nudge.js';
import { local, hm } from './time.js';
import { push } from './push.js';
import * as google from './google.js';

export async function tick(env, now = Date.now()) {
  const db = env.DB, s = await settings(db), due = [];
  for (const i of await all(db, 'SELECT * FROM items WHERE done=0 AND next<=? ORDER BY next LIMIT 50', now)) {
    const n = afterFire(i, now, s);
    // Only the run that changes the row sends it, so overlapping runs can't double up.
    const r = await run(db, 'UPDATE items SET next=?, step=?, asked=? WHERE id=? AND next=? AND done=0', n.next, n.step, now, i.id, i.next);
    if (r.meta.changes) due.push(i);
  }
  const notes = due.filter(i => i.at == null), dated = due.filter(i => i.at != null);
  for (const i of dated) await push(db, { tag: i.id, id: i.id, title: i.t, body: now - i.at < 36e5 * 6 ? 'It’s time.' : 'Still open. Did you do it?', later: 'Snooze 1 hour', url: '/#today' });
  if (notes.length > 2) await push(db, { tag: 'notes', title: `${notes.length} things you wrote down`, body: notes.map(i => i.t).join('\n').slice(0, 600), url: '/#today' });
  else for (const i of notes) await push(db, { tag: i.id, id: i.id, title: i.t, body: 'You wrote this down but didn’t set a date. Still want to do it?', later: 'Not now', url: '/#today' });
  await brief(env, s, now);
}
async function brief(env, s, now) {
  if (!s.brief) return;
  const l = local(now, s.tz), mins = t => +t.slice(0, 2) * 60 + +t.slice(3), late = mins(l.time) - mins(s.brief);
  if (late < 0 || late > 120 || await kvGet(env.DB, 'briefDay') === l.date) return;
  await kvSet(env.DB, 'briefDay', l.date);
  const [from, to] = google.dayRange(l.date, 1, s.tz);
  let list = (await items(env.DB)).filter(i => !i.done && i.at >= from && i.at < to), note = '';
  if (await google.connected(env)) try { list = list.concat((await google.events(env, from, to, s.tz)).filter(e => e.end > now)); } catch { note = 'I couldn’t read your calendar this morning.'; }
  list.sort((a, b) => a.at - b.at);
  const body = [...list.map(i => `${i.allDay ? 'All day' : hm(i.at, s.tz)}  ${i.t}`), note].filter(Boolean).join('\n');
  await push(env.DB, { tag: 'brief', title: list.length ? `Today: ${list.length} thing${list.length > 1 ? 's' : ''}` : 'Nothing planned today', body: body || 'A good day for something from your notes.', url: '/#today' });
}
