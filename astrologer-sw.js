/* astrologer-sw.js — Web Push for the astrologer app.
   The app can be closed; a call request from the visitor app arrives here
   as a push message and wakes the phone with a notification. Tapping it
   opens the app straight on the incoming call screen. */
self.addEventListener('install', function (e) { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {
    data = { title: 'LR Astrology', body: event.data ? event.data.text() : '' };
  }
  var title = data.title || 'కొత్త కాల్';
  var body = data.body || 'కాల్ అభ్యర్థన వచ్చింది — తట్టండి';
  event.waitUntil(self.registration.showNotification(title, {
    body: body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || 'lr-call',
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 120, 300, 120, 300],
    data: { callId: data.callId || '', type: data.type || 'call' },
    actions: [{ action: 'open', title: 'తెరవండి' }]
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var d = event.notification.data || {};
  var url = '/astrologer.html?call=' + encodeURIComponent(d.callId || '') +
            '&type=' + encodeURIComponent(d.type || 'call');
  event.waitUntil((async function () {
    var all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (c.url.indexOf('astrologer') > -1) {
        try { c.postMessage({ call: d }); } catch (e) { }
        try { await c.focus(); } catch (e) { }
        return;
      }
    }
    await clients.openWindow(url);
  })());
});
