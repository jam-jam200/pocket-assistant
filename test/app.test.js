import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
import { encrypt } from '../src/push.js';
import { toUTC, local } from '../src/time.js';
import { tick } from '../src/tick.js';
import { unb64u, b64u } from '../src/auth.js';

// D1's interface over Node's own SQLite.
function d1() {
  const s = new DatabaseSync(':memory:');
  const st = (q, a = []) => ({ bind: (...b) => st(q, b), async all() { return { results: s.prepare(q).all(...a) }; }, async first() { return s.prepare(q).get(...a) ?? null; }, async run() { return { meta: { changes: Number(s.prepare(q).run(...a).changes) } }; } });
  return { prepare: q => st(q), batch: async l => { for (const x of l) await x.run(); } };
}
const O = 'https://pa.test';
async function setup(extra = {}) {
  const env = { DB: d1(), APP_PASSWORD: 'correct horse battery', ...extra };
  const raw = (path, method = 'GET', body, headers = {}) => worker.fetch(new Request(O + path, { method, headers: { origin: O, ...headers }, ...(body && { body: JSON.stringify(body) }) }), env);
  const r = await raw('/api/login', 'POST', { password: env.APP_PASSWORD, tz: 'Europe/London' });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = async (p, m, b) => { const x = await raw('/api/' + p, m, b, { cookie }); return { status: x.status, ...await x.json() }; };
  return { env, raw, api, cookie };
}
async function phone(env, api) {
  const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  await api('push', 'POST', { endpoint: 'https://push.test/x', keys: { p256dh: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), auth: b64u(new Uint8Array(16)) } });
}
const mock = (t, f) => { const real = globalThis.fetch; globalThis.fetch = async (u, i) => f(String(u?.url || u), i ?? u); t.after(() => { globalThis.fetch = real; }); };

test('time zones, including clock changes', () => {
  assert.equal(new Date(toUTC('2026-07-01', '09:00', 'Europe/London')).toISOString(), '2026-07-01T08:00:00.000Z');
  assert.equal(new Date(toUTC('2026-12-01', '09:00', 'Africa/Lagos')).toISOString(), '2026-12-01T08:00:00.000Z');
  assert.equal(new Date(toUTC('2026-03-29', '09:00', 'Europe/London')).toISOString(), '2026-03-29T08:00:00.000Z');
  assert.equal(local(Date.parse('2026-12-31T23:30:00Z'), 'Africa/Lagos').date, '2027-01-01');
});
test('push encryption matches the RFC 8291 example', async () => {
  const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', d = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', raw = unb64u(pub);
  const x = b64u(raw.slice(1, 33)), y = b64u(raw.slice(33)), EC = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await crypto.subtle.importKey('raw', raw, EC, true, []), privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y, d }, EC, false, ['deriveBits']) };
  const out = await encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', { pair, salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('locked without the password, a cookie or the right origin', async () => {
  const { env, raw, cookie } = await setup();
  assert.equal((await raw('/api/state')).status, 401);
  assert.equal((await raw('/api/state', 'GET', null, { cookie: 'pa_session=session.9999999999999.x' })).status, 401);
  assert.equal((await raw('/api/items/a', 'PUT', { t: 'x' }, { cookie, origin: 'https://evil.test' })).status, 403);
  for (let i = 0; i < 10; i++) assert.equal((await raw('/api/login', 'POST', { password: 'no' })).status, 401);
  assert.equal((await raw('/api/login', 'POST', { password: env.APP_PASSWORD })).status, 429);
  env.APP_PASSWORD = 'a different password';
  assert.equal((await raw('/api/state', 'GET', null, { cookie })).status, 401);
  env.APP_PASSWORD = 'short';
  assert.equal((await raw('/api/login', 'POST', { password: 'short' })).status, 503);
});
test('an undated note keeps coming back until it is done', async t => {
  const { env, api } = await setup(); await phone(env, api); await api('settings', 'PUT', { brief: '' });
  let sent = 0; mock(t, async u => { assert.equal(u, 'https://push.test/x'); sent++; return new Response(null, { status: 201 }); });
  let i = await api('items/n1', 'PUT', { t: 'Learn Spanish', at: null });
  const days = [];
  for (let k = 0, prev = Date.now(); k < 4; k++) {
    await tick(env, i.next - 60000); assert.equal(sent, k);
    await tick(env, i.next); assert.equal(sent, k + 1); await tick(env, i.next); assert.equal(sent, k + 1);
    days.push(Math.round((i.next - prev) / 864e5)); prev = i.next;
    i = (await api('state')).items[0]; assert.ok(i.asked); assert.equal(local(i.next, 'Europe/London').time, '09:00');
  }
  assert.deepEqual(days.slice(1), [3, 7, 7]);
  await api('items/n1/act', 'POST', { a: 'done' }); await tick(env, i.next + 864e5); assert.equal(sent, 4);
});
test('dated reminders: fire on time, snooze, and ask again next day', async t => {
  const { env, api } = await setup(); await phone(env, api); await api('settings', 'PUT', { brief: '' });
  let sent = 0; mock(t, async () => { sent++; return new Response(null, { status: 201 }); });
  const at = Date.now() + 36e5; await api('items/a', 'PUT', { t: 'Call Sam', at }); await api('items/g', 'PUT', { t: 'Legs', at, kind: 'gym' });
  await tick(env, at - 1); assert.equal(sent, 0); await tick(env, at); assert.equal(sent, 2);
  const s = (await api('state')).items; assert.ok(s.find(i => i.id === 'a').next > at); assert.equal(s.find(i => i.id === 'g').next, null);
  const z = await api('items/a/act', 'POST', { a: 'later' }); assert.ok(Math.abs(z.next - Date.now() - 36e5) < 5000);
});
test('many notes at once arrive as one message, and dead phones are dropped', async t => {
  const { env, api } = await setup(); await phone(env, api); await api('settings', 'PUT', { brief: '' });
  let sent = 0; mock(t, async () => { sent++; return new Response(null, { status: 410 }); });
  let i; for (const n of 'abcd') i = await api('items/' + n, 'PUT', { t: n });
  await tick(env, i.next); assert.equal(sent, 1); assert.equal((await api('state')).phones, 0);
});
test('morning summary goes out once a day', async t => {
  const { env, api } = await setup(); await phone(env, api);
  let sent = 0; mock(t, async () => { sent++; return new Response(null, { status: 201 }); });
  const m = toUTC('2030-05-01', '07:30', 'Europe/London');
  await tick(env, m - 6e4); await tick(env, m); await tick(env, m + 6e4); assert.equal(sent, 1); await tick(env, m + 864e5); assert.equal(sent, 2);
});
test('Google: sign-in, listing, moving, expired access', async t => {
  const { env, api, raw, cookie } = await setup({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec' }); let patch, revoked = false;
  mock(t, async (u, i) => {
    if (u.includes('/token')) return revoked ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'A', refresh_token: 'R', expires_in: revoked === null ? 0 : 3600, scope: 'https://www.googleapis.com/auth/calendar.events' });
    const e = { id: 'e1', summary: 'Dentist', start: { dateTime: '2030-01-01T10:00:00Z' }, end: { dateTime: '2030-01-01T10:30:00Z' } };
    if (i.method === 'PATCH') { patch = JSON.parse(i.body); return Response.json({ ...e, ...patch }); }
    return Response.json(u.includes('/e1') ? e : { items: [e, { id: 'e2', summary: 'Holiday', start: { date: '2030-01-02' }, end: { date: '2030-01-03' } }] });
  });
  const r = await raw('/auth/google', 'GET', null, { cookie }), st = new URL(r.headers.get('location')).searchParams.get('state'), oc = r.headers.get('set-cookie').split(';')[0];
  assert.match((await raw(`/auth/callback?code=c&state=${st}`, 'GET', null, { cookie })).headers.get('location'), /retry/);
  assert.match((await raw(`/auth/callback?code=c&state=${st}`, 'GET', null, { cookie: cookie + '; ' + oc })).headers.get('location'), /google=ok/);
  const from = Date.parse('2030-01-01'); const l = await (await raw(`/api/events?from=${from}&to=${from + 6048e5}`, 'GET', null, { cookie })).json();
  assert.equal(l[0].t, 'Dentist'); assert.equal(l[1].allDay, true);
  await api('events/e1', 'PUT', { at: Date.parse('2030-01-01T15:00:00Z') }); assert.equal(patch.end.dateTime, '2030-01-01T15:30:00.000Z');
  const { kvGet, kvSet } = await import('../src/db.js'); await kvSet(env.DB, 'google', { ...await kvGet(env.DB, 'google'), exp: 0 }); revoked = true;
  assert.equal((await api(`events?from=${from}&to=${from + 1}`)).status, 409); assert.equal((await api('state')).google.connected, false);
});
test('AI: runs tools, saves an undated note, replies', async t => {
  const { env, api } = await setup({ ANTHROPIC_API_KEY: 'k' }); const seen = [];
  mock(t, async (u, i) => {
    const b = JSON.parse(typeof i.body === 'string' ? i.body : await new Response(i.body).text()); seen.push(b);
    const first = seen.length === 1;
    return Response.json({ id: 'm' + seen.length, type: 'message', role: 'assistant', model: b.model, stop_reason: first ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: first ? [{ type: 'tool_use', id: 'tu', name: 'save_item', input: { title: 'Fix the tap', at: null, kind: 'task', link: null } }] : [{ type: 'text', text: 'Noted.' }] });
  });
  const r = await api('chat', 'POST', { text: 'take note fix the tap' }); assert.equal(r.reply, 'Noted.');
  const s = await api('state'); assert.equal(s.items[0].t, 'Fix the tap'); assert.equal(s.items[0].at, null); assert.ok(s.items[0].next); assert.equal(s.chat.length, 2);
  assert.equal(seen[1].messages.length, 3); assert.equal(JSON.parse(seen[1].messages[2].content[0].content).ok, true); assert.ok(seen[0].tools.every(x => x.strict));
});
