self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Bedre funn', { body: d.body, tag: d.tag, icon: '/icon-192.png', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const [c] = await self.clients.matchAll({ type: 'window' });
    if (c) { await c.focus(); return c.navigate(e.notification.data.url); }
    return self.clients.openWindow(e.notification.data.url);
  })());
});
