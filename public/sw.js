self.addEventListener('push', function(event) {
  const data = event.data ? event.data.json() : { title: 'TermuxGram', body: '새 연락이 도착했습니다!' };
  const options = {
    body: data.body || '',
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    vibrate: [200, 100, 200, 100, 200],
    requireInteraction: true,
    data: data.url ? { url: data.url } : {}
  };
  event.waitUntil(self.registration.showNotification(data.title || 'TermuxGram', options));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data.url || '/'));
});
