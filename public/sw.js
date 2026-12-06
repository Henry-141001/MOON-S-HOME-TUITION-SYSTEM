// Moons HomeTuition service worker: shows phone notifications sent by the server.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Moons HomeTuition", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Moons HomeTuition";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/brand/icon-192.png",
      badge: "/brand/icon-192.png",
      tag: data.tag || undefined,
      data: { url: data.url || "/ibu-bapa/notifikasi" },
    }),
  );
});

// Tapping the notification opens (or focuses) the portal on the right page.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/ibu-bapa/notifikasi", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
