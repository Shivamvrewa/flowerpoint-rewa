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
      data: { url: data.url || "/admin", orderId: data.orderId || "" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const orderId = event.notification.data?.orderId || "";
  const baseUrl = event.notification.data?.url || "/admin";
  const targetUrl =
    orderId && (event.action === "accept" || event.action === "decline")
      ? `/admin?orderId=${encodeURIComponent(orderId)}&action=${event.action}`
      : baseUrl;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/admin") && "focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
