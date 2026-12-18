self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("Visionaries Village Banking", {
    body: "There's new activity in your group. Sign in to review your notifications.",
    tag: "group-activity",
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(new URL("/", self.location.origin).href));
});
