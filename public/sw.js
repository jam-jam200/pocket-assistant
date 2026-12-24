// Shows reminders when the app is closed, and lets it open without a connection.
const C = 'pa-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|auth)\//.test(u.pathname)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(C).then(k => k.put(u.pathname, c)); } return r; }).catch(async () => await caches.match(u.pathname) || Response.error()));
});
const show = m => self.registration.showNotification(m.title, { body: m.body, tag: m.tag, renotify: true, icon: '/icon-192.png', badge: '/badge.png', data: m,
  actions: m.id ? [{ action: 'done', title: 'Done' }, { action: 'later', title: m.later }] : [] });
self.addEventListener('push', e => { let m; try { m = e.data.json(); } catch { m = { title: 'Reminder', body: 'Open the app to see it.', url: '/' }; } e.waitUntil(show(m)); });
self.addEventListener('notificationclick', e => {
  const m = e.notification.data || {}; e.notification.close();
  e.waitUntil((async () => {
    const wins = await clients.matchAll({ type: 'window' });
    if (e.action) {
      const r = await fetch(`/api/items/${m.id}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a: e.action }) }).catch(() => null);
      if (r?.ok) return wins.forEach(w => w.postMessage('refresh'));
      return show({ ...m, body: 'That didn’t save. Tap to open the app and try again.', later: m.later });
    }
    if (wins[0]) { wins[0].postMessage('refresh'); return wins[0].focus(); }
    return clients.openWindow(m.url || '/');
  })());
});
