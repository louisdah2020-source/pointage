'use strict';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  if (!payload || typeof payload !== 'object') payload = {};

  const title = typeof payload.title === 'string' ? payload.title : 'Pointage';
  const body = typeof payload.body === 'string' ? payload.body : 'Vous avez une nouvelle notification.';
  const targetUrl = new URL(
    typeof payload.url === 'string' ? payload.url : '/',
    self.location.origin
  );
  const notification = {
    title,
    body,
    url: targetUrl.origin === self.location.origin ? targetUrl.href : `${self.location.origin}/`
  };

  event.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body,
      icon: '/logo.jpg',
      badge: '/logo.jpg',
      data: { url: notification.url }
    }),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        client.postMessage({ type: 'PUSH_NOTIFICATION', notification });
      }
    })
  ]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = new URL(
    event.notification.data && event.notification.data.url || '/',
    self.location.origin
  );
  const safeUrl = targetUrl.origin === self.location.origin
    ? targetUrl.href
    : `${self.location.origin}/`;

  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    const existing = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      return existing.navigate(safeUrl).then(() => existing.focus());
    }
    return self.clients.openWindow(safeUrl);
  }));
});
