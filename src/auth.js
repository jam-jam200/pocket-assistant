// One user, one password. Sessions are signed cookies; changing the password ends them all.
import { kvGet, kvSet, kvDel, Bad } from './db.js';
const enc = new TextEncoder();
export const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function sign(env, text) {
  const k = await crypto.subtle.importKey('raw', enc.encode('pocket:' + env.APP_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
export const passwordReady = env => (env.APP_PASSWORD || '').length >= 12;
export async function token(env, use, ttl) { const x = `${use}.${Date.now() + ttl}`; return `${x}.${await sign(env, x)}`; }
export async function check(env, use, t) {
  if (!passwordReady(env)) return false;
  const [u, exp, sig] = String(t || '').split('.');
  return u === use && +exp > Date.now() && !!sig && same(sig, await sign(env, `${u}.${exp}`));
}
export const cookie = (req, n) => (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(n + '='))?.slice(n.length + 1);
export const loggedIn = (env, req) => check(env, 'session', cookie(req, 'pa_session'));
export async function login(env, password) {
  if (!passwordReady(env)) throw new Bad('Set APP_PASSWORD in Cloudflare first. It needs at least 12 characters.', 503);
  const f = await kvGet(env.DB, 'fails') || { n: 0, until: 0 };
  if (f.until > Date.now()) throw new Bad('Too many tries. Wait 15 minutes.', 429);
  if (!same(await sign(env, 'pw:' + password), await sign(env, 'pw:' + env.APP_PASSWORD))) {
    const n = f.n + 1;
    await kvSet(env.DB, 'fails', n >= 10 ? { n: 0, until: Date.now() + 9e5 } : { n, until: 0 });
    throw new Bad('That password isn’t right.', 401);
  }
  await kvDel(env.DB, 'fails');
  return token(env, 'session', 365 * 864e5);
}
