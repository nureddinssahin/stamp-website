// Yalnızca bildirimler için; önbellek tutmaz.
self.addEventListener('push', (e) => {
  const { title, body, code } = e.data.json();
  e.waitUntil(self.registration.showNotification(title,
    { body, icon: 'icons/icon-192.png', tag: 'su', renotify: true, data: code }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const room = e.notification.data ? './#/room/' + e.notification.data : './';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(([page]) => {
      if (!page) return clients.openWindow(room);
      if (e.notification.data) page.postMessage(e.notification.data);
      return page.focus();
    }));
});
