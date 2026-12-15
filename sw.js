// Yalnızca bildirimler için; önbellek tutmaz.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((list) => (list[0] ? list[0].focus() : clients.openWindow('./'))));
});
