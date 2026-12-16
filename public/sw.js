/**
 * FitBee Service Worker
 * Handles background push notifications, system action clicks, and deep linking.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch (err) {
    payload = {
      title: 'FitBee',
      body: event.data.text() || 'You have updates waiting in FitBee.',
    };
  }

  const nestedData = payload && typeof payload.data === 'object' && payload.data !== null ? payload.data : {};
  const title = payload.title || 'FitBee';
  const options = {
    body: payload.body || '',
    icon: payload.icon || '/icons/icon-192.png',
    badge: payload.badge || '/icons/badge-72.png',
    tag: payload.tag || 'fitbee-reminder',
    renotify: true,
    data: {
      url: nestedData.url || payload.url || '/',
      state: nestedData.state || payload.state || 'GENERAL',
      intensity: nestedData.intensity || payload.intensity,
      slot: nestedData.slot || payload.slot,
      messageId: nestedData.messageId || payload.messageId,
      timestamp: Date.now(),
    },
    actions: payload.actions || [
      {
        action: 'open',
        title: 'Open FitBee',
      },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetPath = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            if (targetPath && targetPath !== '/') {
              client.postMessage({
                type: 'FITBEE_NAVIGATE',
                url: targetPath,
              });
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetPath);
        }
      })
  );
});
