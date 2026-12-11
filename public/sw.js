// 可安裝網頁的背景程式。刻意不快取任何網頁或程式：部署新版後下次開啟就是新版，不會卡在舊畫面。
// 只做三件事：沒網路時顯示一頁說明、收推播、點通知開到那張卡或那則訊息
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const offlinePage = () => {
  const zh = (self.navigator.language || 'zh').startsWith('zh');
  const text = zh ? '目前沒網路，連上後會自動更新' : 'You are offline. This page reloads when the connection is back.';
  const retry = zh ? '重試' : 'Retry';
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aigile-Switch</title>
<body style="margin:0;font:16px/1.6 system-ui,sans-serif;background:#f6f7f9;color:#1f2937">
<p role="status" style="margin:0;padding:12px 16px;background:#fef9e7;color:#92400e">⚠ ${text}</p>
<p style="padding:0 16px"><a href="" style="color:#1d4ed8">${retry}</a></p>
<script>addEventListener('online', () => location.reload())</script>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
};

self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') event.respondWith(fetch(event.request).catch(offlinePage));
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* 內容壞掉也要跳一則，否則瀏覽器會自己顯示預設通知 */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Aigile-Switch', {
    body: data.body || '',
    tag: data.tag,
    icon: '/icons/app-192.png',
    badge: '/icons/app-192.png',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + '/';
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (!open) {
      // 讓 app 知道是點通知開的，可以提示一下
      const first = new URL(url);
      first.searchParams.set('from', 'push');
      return self.clients.openWindow(first.href);
    }
    await open.focus();
    open.postMessage({ type: 'open', url });
  })());
});
