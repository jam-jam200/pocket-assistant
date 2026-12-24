import { kvGet, kvSet, kvDel, Bad } from './db.js';
import { local, toUTC, addDays } from './time.js';
const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events', TOKEN = 'https://oauth2.googleapis.com/token';
export const configured = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const connected = async env => configured(env) && !!(await kvGet(env.DB, 'google'))?.refresh;
export const authUrl = (env, origin, state) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: env.GOOGLE_CLIENT_ID, redirect_uri: origin + '/auth/callback', response_type: 'code', access_type: 'offline', prompt: 'consent', state,
  scope: 'https://www.googleapis.com/auth/calendar.events' });
const post = (env, f) => fetch(TOKEN, { method: 'POST', signal: AbortSignal.timeout(10000), body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...f }) });
export async function finish(env, origin, code) {
  const r = await post(env, { code, grant_type: 'authorization_code', redirect_uri: origin + '/auth/callback' }), j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) throw new Bad('Google didn’t complete the sign-in. Please try connecting again.', 502);
  if (!(j.scope || '').includes('calendar.events')) throw new Bad('Calendar access wasn’t ticked on Google’s screen. Please connect again and allow it.', 403);
  await kvSet(env.DB, 'google', { refresh: j.refresh_token, access: j.access_token, exp: Date.now() + j.expires_in * 1000 });
}
export async function disconnect(env) {
  const g = await kvGet(env.DB, 'google');
  await kvDel(env.DB, 'google');
  if (g) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: g.refresh }) }).catch(() => {});
}
async function access(env) {
  const g = await kvGet(env.DB, 'google');
  if (!g?.refresh) throw new Bad('Google Calendar isn’t connected.', 409);
  if (g.exp > Date.now() + 6e4) return g.access;
  const r = await post(env, { refresh_token: g.refresh, grant_type: 'refresh_token' }), j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error === 'invalid_grant') { await kvDel(env.DB, 'google'); throw new Bad('Google signed the app out. Connect your calendar again in Settings.', 409); }
    throw new Bad('Google Calendar isn’t answering right now.', 502);
  }
  await kvSet(env.DB, 'google', { ...g, access: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}
async function call(env, path, init = {}) {
  const r = await fetch(CAL + path, { ...init, signal: AbortSignal.timeout(10000), headers: { authorization: 'Bearer ' + await access(env), 'content-type': 'application/json' } });
  if (r.status === 204) return null;
  if (r.status === 404 || r.status === 410) throw new Bad('That event isn’t in your calendar any more.', 404);
  if (r.status === 403) throw new Bad('Google refused that. The event may belong to someone else, or the Calendar API may be off.', 403);
  if (!r.ok) throw new Bad('Google Calendar isn’t answering right now.', 502);
  return r.json();
}
const shape = (e, tz) => { const day = !e.start.dateTime;
  return { id: e.id, t: e.summary || 'Untitled event', kind: 'event', g: true, allDay: day, link: e.htmlLink || '', done: false,
    at: day ? toUTC(e.start.date, '00:00', tz) : Date.parse(e.start.dateTime), end: day ? toUTC(e.end.date, '00:00', tz) : Date.parse(e.end.dateTime) }; };
export async function events(env, from, to, tz) {
  const out = []; let pageToken;
  do {
    const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    if (pageToken) q.set('pageToken', pageToken);
    const j = await call(env, '?' + q);
    out.push(...(j.items || []).filter(e => e.status !== 'cancelled' && e.start).map(e => shape(e, tz)));
    pageToken = j.nextPageToken;
  } while (pageToken && out.length < 1000);
  return out;
}
/** Create (no id) or change an event. A move keeps its length unless `end` is given. */
export async function saveEvent(env, id, f, tz) {
  const b = {}; let old;
  if (id) old = shape(await call(env, '/' + encodeURIComponent(id)), tz);
  if (f.t !== undefined) { b.summary = String(f.t).trim().slice(0, 300); if (!b.summary) throw new Bad('It needs a title.'); }
  if (!id && (!b.summary || f.at == null)) throw new Bad('An event needs a title and a time.');
  if (f.at != null && f.at !== old?.at || f.end != null) {
    const at = f.at ?? old.at, end = f.end ?? at + (old && !old.allDay ? old.end - old.at : 36e5);
    if (!(end > at)) throw new Bad('The event has to end after it starts.');
    b.start = { dateTime: new Date(at).toISOString(), timeZone: tz, date: null }; b.end = { dateTime: new Date(end).toISOString(), timeZone: tz, date: null };
  }
  return shape(await call(env, id ? '/' + encodeURIComponent(id) : '', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(b) }), tz);
}
export const deleteEvent = (env, id) => call(env, '/' + encodeURIComponent(id), { method: 'DELETE' });
export const dayRange = (date, days, tz) => [toUTC(date, '00:00', tz), toUTC(addDays(date, days), '00:00', tz)];
export const today = tz => local(Date.now(), tz).date;
