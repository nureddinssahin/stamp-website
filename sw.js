// Yalnızca bildirimler için; önbellek tutmaz.
self.addEventListener('push', (e) => {
  const { title, body, code } = e.data.json();
  e.waitUntil(self.registration.showNotification(title,
    { body, icon: 'icons/icon-192.png', tag: 'su', renotify: true, data: code }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const app = self.registration.scope + 'app';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((pages) => {
      const page = pages.find((p) => [app, app + '.html'].includes(p.url.split(/[?#]/)[0])); // tanıtım sekmesi odayı açamaz
      if (!page) return clients.openWindow(app + (e.notification.data ? '#/room/' + e.notification.data : ''));
      if (e.notification.data) page.postMessage(e.notification.data);
      return page.focus();
    }));
});
