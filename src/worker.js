import { init, run, all, items, settings, saveItem, saveSettings, act, kvGet, kvSet, Bad } from './db.js';
import { loggedIn, login, token, check, cookie, passwordReady } from './auth.js';
import { validTz } from './time.js';
import { vapid, push } from './push.js';
import * as google from './google.js';
import { chat, explain } from './ai.js';
import { tick } from './tick.js';

const json = (d, status = 200, headers = {}) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const go = (to, set) => new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', ...(set && { 'set-cookie': set }) } });
const ck = (n, v, age, url) => `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;

async function route(req, env, url) {
  const db = env.DB, m = req.method, p = url.pathname, seg = p.split('/').slice(2).map(decodeURIComponent);
  if (m !== 'GET' && req.headers.get('origin') !== url.origin) throw new Bad('Blocked.', 403);
  const body = async () => { const t = await req.text(); if (t.length > 2e4) throw new Bad('That is too long.', 413); let j; try { j = JSON.parse(t || '{}'); } catch { throw new Bad('Bad request.'); } if (!j || typeof j !== 'object') throw new Bad('Bad request.'); return j; };
  await init(db);

  if (p === '/api/login' && m === 'POST') { const b = await body(), t = await login(env, String(b.password || '')); if (validTz(b.tz)) await saveSettings(db, { tz: b.tz }, Date.now(), validTz); await kvSet(db, 'origin', url.origin); return json({ ok: true }, 200, { 'set-cookie': ck('pa_session', t, 31536000, url) }); }
  if (!await loggedIn(env, req)) { if (p.startsWith('/auth/')) return go('/'); return json({ error: passwordReady(env) ? 'Please sign in.' : 'Set APP_PASSWORD in Cloudflare first. It needs at least 12 characters.', login: true }, 401); }
  if (p === '/api/logout' && m === 'POST') return json({ ok: true }, 200, { 'set-cookie': ck('pa_session', '', 0, url) });

  if (p === '/auth/google' && m === 'GET') { if (!google.configured(env)) throw new Bad('Google isn’t set up yet.', 409); const st = await token(env, 'oauth' + crypto.randomUUID().replace(/-/g, ''), 6e5); return go(google.authUrl(env, url.origin, st), ck('pa_oauth', st, 600, url)); }
  if (p === '/auth/callback' && m === 'GET') {
    const st = url.searchParams.get('state') || '', clear = ck('pa_oauth', '', 0, url);
    if (!st || st !== cookie(req, 'pa_oauth') || !await check(env, st.split('.')[0], st)) return go('/?google=retry#settings', clear);
    if (!url.searchParams.get('code')) return go('/?google=cancelled#settings', clear);
    try { await google.finish(env, url.origin, url.searchParams.get('code')); } catch (e) { return go('/?google=' + (e.status === 403 ? 'scope' : 'failed') + '#settings', clear); }
    return go('/?google=ok#settings', clear);
  }

  if (p === '/api/state' && m === 'GET') return json({ items: await items(db), settings: await settings(db), chat: (await all(db, 'SELECT role,t FROM chat ORDER BY id DESC LIMIT 60')).reverse(), ai: !!env.ANTHROPIC_API_KEY, google: { configured: google.configured(env), connected: await google.connected(env) }, vapid: (await vapid(db)).pub, phones: (await all(db, 'SELECT endpoint FROM subs')).length });
  if (p === '/api/settings' && m === 'PUT') return json(await saveSettings(db, await body(), Date.now(), validTz));
  if (seg[0] === 'items' && seg[1]) {
    if (seg[2] === 'act' && m === 'POST') return json(await act(db, seg[1], (await body()).a));
    if (m === 'PUT') return json(await saveItem(db, seg[1], await body()));
    if (m === 'DELETE') { await run(db, 'DELETE FROM items WHERE id=?', seg[1]); return json({ ok: true }); }
  }
  if (seg[0] === 'events') {
    const s = await settings(db);
    if (m === 'GET') { const f = +url.searchParams.get('from'), t = +url.searchParams.get('to'); if (!(t > f) || t - f > 63 * 864e5) throw new Bad('Bad range.'); return json(await google.events(env, f, t, s.tz)); }
    if (m === 'POST' && !seg[1]) return json(await google.saveEvent(env, null, await body(), s.tz));
    if (m === 'PUT' && seg[1]) return json(await google.saveEvent(env, seg[1], await body(), s.tz));
    if (m === 'DELETE' && seg[1]) { await google.deleteEvent(env, seg[1]); return json({ ok: true }); }
  }
  if (p === '/api/google' && m === 'DELETE') { await google.disconnect(env); return json({ ok: true }); }
  if (p === '/api/push' && m === 'POST') {
    const b = await body(), k = b.keys || {}, b64 = /^[\w-]+=*$/;
    if (!/^https:\/\//.test(b.endpoint || '') || !b64.test(k.p256dh || '') || !b64.test(k.auth || '')) throw new Bad('This browser gave an unusable notification address.');
    await run(db, 'INSERT INTO subs (endpoint,p256dh,auth) VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth', b.endpoint, k.p256dh, k.auth);
    return json({ ok: true });
  }
  if (p === '/api/push/test' && m === 'POST') return json({ sent: await push(db, { tag: 'test', title: 'Notifications work', body: 'This is how your reminders will arrive.', url: '/#today' }) });
  if (p === '/api/chat' && m === 'POST') {
    const t = String((await body()).text || '').trim().slice(0, 8000);
    if (!t) throw new Bad('Write something first.');
    if (!env.ANTHROPIC_API_KEY) throw new Bad('The AI isn’t connected yet.', 409);
    try { return json({ reply: await chat(env, t) }); } catch (e) { throw explain(e); }
  }
  throw new Bad('Not found.', 404);
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!/^\/(api|auth)\//.test(url.pathname)) return env.ASSETS.fetch(req);
    try { return await route(req, env, url); }
    catch (e) { if (e instanceof Bad) return json({ error: e.message }, e.status); console.error(e.stack || e); return json({ error: 'Something went wrong on the server.' }, 500); }
  },
  async scheduled(_, env) { await init(env.DB); await tick(env); },
};
