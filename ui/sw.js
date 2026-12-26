// Shows a notification when the agent has something. The push itself is empty; the words come from the person's own Worker.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => e.waitUntil((async () => {
  let n = { title: "Lampkeeper", body: "Something is new." };
  try { const r = await fetch("/api/do", { method: "POST", credentials: "same-origin", body: JSON.stringify({ action: "latest" }) }); if (r.ok) n = await r.json(); } catch { /* offline */ }
  await self.registration.showNotification(n.title, { body: n.body, icon: "/icon-192.png", badge: "/icon-192.png", tag: "lampkeeper" });
})()));
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil((async () => { const w = await self.clients.matchAll({ type: "window" }); if (w[0]) return w[0].focus(); return self.clients.openWindow("/"); })()); });
