self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {
    title: "New Flower Order - Rewa",
    body: "Tap to view order in FlowerPoint Admin",
    url: "/admin"
  };

  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch {
      data.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/images/admin-icon.svg",
      badge: "/images/admin-icon.svg",
      vibrate: [300, 100, 300, 100, 300],
      tag: "fp-order-" + Date.now(),
      renotify: true,
      requireInteraction: true,
      actions: [
        { action: "accept", title: "✅ Accept" },
        { action: "decline", title: "❌ Decline" }
      ],
      data: { url: data.url || "/admin" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/admin";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/admin") && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
