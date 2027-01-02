// ڤايبز: shows notifications (also when the app is closed, through web push) and opens the app when one is tapped. It caches nothing.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const mine = cs => cs.filter(x => new URL(x.url).origin === self.location.origin);
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { b: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const open = mine(cs), seen = open.find(c => c.visibilityState === 'visible');
    open.forEach(c => c.postMessage({ vzPush: d }));
    if (seen && !d.call) return; /* the open app shows its own banner */
    return self.registration.showNotification(d.t || 'ڤايبز', {
      body: d.b || '', tag: d.g || 'vibez', renotify: true, icon: '/icon-192.png?v=4', badge: '/icon-192.png?v=4',
      vibrate: d.call ? [400, 200, 400, 200, 400] : [30, 60, 30], requireInteraction: !!d.call, data: { u: d.u || '/', call: d.call || '' }
    });
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = mine(cs)[0];
    if (c) { c.postMessage({ vzOpen: d }); return c.focus(); }
    return self.clients.openWindow(d.call ? '/#call-' + d.call : (d.u || '/'));
  }));
});
