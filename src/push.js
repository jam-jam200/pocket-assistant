// Web Push (RFC 8291 encryption, RFC 8292 sender keys) with the built-in crypto.
import { kvGet, kvSet, all, run } from './db.js';
import { b64u, unb64u } from './auth.js';
const enc = new TextEncoder(), EC = { name: 'ECDH', namedCurve: 'P-256' }, DSA = { name: 'ECDSA', namedCurve: 'P-256' };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
/** `test` lets the published RFC example be checked with its fixed key and salt. */
export async function encrypt(text, p256dh, auth, test) {
  const ua = unb64u(p256dh), pair = test?.pair ?? await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), salt = test?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await crypto.subtle.importKey('raw', ua, EC, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), secret, cat(enc.encode('WebPush: info\0'), ua, as), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, body);
}
export async function vapid(db) {
  let v = await kvGet(db, 'vapid');
  if (!v) {
    const p = await crypto.subtle.generateKey(DSA, true, ['sign', 'verify']);
    v = { pub: b64u(await crypto.subtle.exportKey('raw', p.publicKey)), jwk: await crypto.subtle.exportKey('jwk', p.privateKey) };
    await run(db, 'INSERT OR IGNORE INTO kv (k,v) VALUES (?,?)', 'vapid', JSON.stringify(v));
    v = await kvGet(db, 'vapid');
  }
  return v;
}
/** Sends to every phone or browser that allowed notifications. Returns how many accepted it. */
export async function push(db, msg) {
  const subs = await all(db, 'SELECT * FROM subs');
  if (!subs.length) return 0;
  const v = await vapid(db), key = await crypto.subtle.importKey('jwk', v.jwk, DSA, false, ['sign']);
  const sub = await kvGet(db, 'origin') || 'https://example.com';
  const res = await Promise.all(subs.map(async s => {
    try {
      const head = b64u(enc.encode('{"typ":"JWT","alg":"ES256"}')) + '.' + b64u(enc.encode(JSON.stringify({ aud: new URL(s.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub })));
      const jwt = head + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)));
      const r = await fetch(s.endpoint, { method: 'POST', body: await encrypt(JSON.stringify(msg), s.p256dh, s.auth), signal: AbortSignal.timeout(10000),
        headers: { authorization: `vapid t=${jwt}, k=${v.pub}`, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' } });
      if (r.status === 404 || r.status === 410) await run(db, 'DELETE FROM subs WHERE endpoint=?', s.endpoint);
      else if (!r.ok) console.error('push refused', r.status);
      return r.ok;
    } catch (e) { console.error('push failed', e.message); return false; }
  }));
  return res.filter(Boolean).length;
}
