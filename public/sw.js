// ListenShorts - Service Worker
// ホーム画面に追加して使うための最小限のものと、通知（Web Push）の表示。
// オフライン用のキャッシュはしない（動画の再生にはどのみちネットが必要で、古い画面が残る不具合を避けるため）。

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// サーバー（Supabase の Edge Function）からの通知を表示する
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "ListenShorts", {
      body: data.body || "",
      tag: data.tag || "ls",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: data.url || "/" },
    }),
  );
});

// 通知をタップしたら、開いている画面があればそれを前面に出し、なければアプリを開く
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(event.notification.data?.url || "/");
    })(),
  );
});

// 通知の fetch は横取りしない（通信はすべてブラウザに任せる）
