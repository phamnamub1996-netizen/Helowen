const SW_CACHE_NAME = 'vinclub-pwa-shell-v8';

function resolveScopedUrl(relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '');
  return new URL(clean, self.registration.scope).href;
}

function getPrecacheUrls() {
  return [
    resolveScopedUrl('manifest.webmanifest'),
    resolveScopedUrl('admin-manifest.webmanifest'),
    resolveScopedUrl('icons/icon-192.png'),
    resolveScopedUrl('icons/icon-512.png'),
    resolveScopedUrl('icons/icon-maskable-512.png'),
    resolveScopedUrl('icons/apple-touch-icon.png'),
  ];
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SW_CACHE_NAME)
      .then((cache) => cache.addAll(getPrecacheUrls()).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SW_CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const scopePath = new URL(self.registration.scope).pathname;
  const relPath = url.pathname.startsWith(scopePath)
    ? `/${url.pathname.slice(scopePath.length).replace(/^\/+/, '')}`
    : url.pathname;

  // Không bao giờ can thiệp module Vite dev hoặc chunk JS/CSS đã hash.
  if (
    relPath.startsWith('/@') ||
    relPath.startsWith('/src/') ||
    relPath.startsWith('/assets/') ||
    request.destination === 'script' ||
    request.destination === 'style'
  ) {
    return;
  }

  // Luôn đi thẳng mạng cho API và tài liệu HTML để tự động nhận bản cập nhật mới nhất,
  // đồng thời lưu bản sao trang HTML vào cache để mở lại mượt khi mất mạng trên Android / iPhone.
  if (
    relPath.startsWith('/api/') ||
    relPath === '/sw.js' ||
    request.mode === 'navigate' ||
    request.destination === 'document'
  ) {
    const isApi = relPath.startsWith('/api/');
    const isDocument = request.mode === 'navigate' || request.destination === 'document';
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (isDocument && response && response.ok) {
            const copy = response.clone();
            caches.open(SW_CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          if (isApi) {
            return new Response(
              JSON.stringify({ ok: false, error: 'Mất kết nối mạng (Offline). Vui lòng thử lại.' }),
              {
                status: 503,
                statusText: 'Service Unavailable',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              },
            );
          }
          const cached =
            (await caches.match(request)) ||
            (relPath.startsWith('/admin')
              ? await caches.match(resolveScopedUrl('admin'))
              : await caches.match(resolveScopedUrl('')));
          if (cached) return cached;
          return new Response(
            '<!doctype html><html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/><title>VinClub — Ngoại tuyến</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#edf8fa;color:#083a56;text-align:center}.card{max-width:360px;background:#fff;border-radius:20px;padding:24px;box-shadow:0 12px 32px rgba(8,58,86,.12)}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#466a78;margin:0 0 18px;line-height:1.5}button{background:#083a56;color:#fff;border:0;border-radius:12px;padding:12px 20px;font-size:14px;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h1>Đang ngoại tuyến</h1><p>Không có kết nối mạng. Vui lòng bật Wi‑Fi hoặc 4G/5G rồi thử lại để tiếp tục đồng bộ VinClub.</p><button onclick="location.reload()">Thử kết nối lại</button></div></body></html>',
            {
              status: 503,
              statusText: 'Offline',
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            },
          );
        }),
    );
    return;
  }

  // Biểu tượng & manifest: stale-while-revalidate nhẹ để mở app PWA mượt.
  if (
    relPath.startsWith('/icons/') ||
    relPath === '/manifest.webmanifest' ||
    relPath === '/admin-manifest.webmanifest'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              const copy = response.clone();
              caches.open(SW_CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      }),
    );
  }
});

self.addEventListener('message', (event) => {
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (payload.type === 'CLEAR_APP_BADGE') {
    if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
      event.waitUntil(self.navigator.clearAppBadge().catch(() => undefined));
    }
    return;
  }

  if (payload.type === 'SHOW_NOTIFICATION') {
    const title = typeof payload.title === 'string' && payload.title ? payload.title : 'VinClub';
    const body = typeof payload.body === 'string' ? payload.body : '';
    const tag = typeof payload.tag === 'string' ? payload.tag : `vinclub-${Date.now()}`;
    const action = typeof payload.action === 'string' ? payload.action : 'notifications';
    const url =
      typeof payload.url === 'string' && payload.url.startsWith('/')
        ? payload.url
        : action === 'cskh'
          ? '/?open=cskh'
          : action === 'privileges'
            ? '/?open=privileges'
            : '/?open=notifications';

    const iconUrl = resolveScopedUrl('icons/icon-192.png');
    const options = {
      body,
      icon: iconUrl,
      badge: iconUrl,
      tag,
      renotify: true,
      vibrate: [140, 60, 140],
      data: { url, action },
    };
    if (typeof payload.image === 'string' && (payload.image.startsWith('/') || payload.image.startsWith('https://'))) {
      options.image = payload.image;
    }

    event.waitUntil(self.registration.showNotification(title, options));
  }
});

// Nhận Web Push từ máy chủ ngay cả khi người dùng đã đóng app / tắt màn hình điện thoại
self.addEventListener('push', (event) => {
  let title = 'VinClub · Thông báo mới';
  let body = 'Bạn có cập nhật mới trong tài khoản VinClub.';
  let url = '/?open=notifications';
  let action = 'notifications';
  let tag = `vinclub-push-${Date.now()}`;
  let image;
  let unreadCount;

  if (event.data) {
    try {
      const data = event.data.json();
      if (typeof data.title === 'string' && data.title) title = data.title;
      if (typeof data.body === 'string' && data.body) body = data.body;
      if (typeof data.action === 'string' && data.action) action = data.action;
      if (typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')) {
        url = data.url;
      } else {
        url =
          action === 'cskh'
            ? '/?open=cskh'
            : action === 'privileges'
              ? '/?open=privileges'
              : '/?open=notifications';
      }
      if (typeof data.tag === 'string' && data.tag) tag = data.tag;
      if (typeof data.image === 'string' && (data.image.startsWith('/') || data.image.startsWith('https://'))) {
        image = data.image;
      }
      if (typeof data.unreadCount === 'number' && Number.isFinite(data.unreadCount)) {
        unreadCount = data.unreadCount;
      }
    } catch {
      const text = event.data.text();
      if (text) body = text;
    }
  }

  const iconUrl = resolveScopedUrl('icons/icon-192.png');
  const options = {
    body,
    icon: iconUrl,
    badge: iconUrl,
    tag,
    renotify: true,
    vibrate: [150, 60, 150],
    timestamp: Date.now(),
    data: { url, action },
  };
  if (image) {
    options.image = image;
  }

  const tasks = [self.registration.showNotification(title, options)];
  if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
    tasks.push(
      (typeof unreadCount === 'number' && unreadCount > 0
        ? self.navigator.setAppBadge(unreadCount)
        : self.navigator.setAppBadge()
      ).catch(() => undefined),
    );
  }

  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const action = typeof data.action === 'string' ? data.action : 'notifications';
  const rawUrl = typeof data.url === 'string' ? data.url : '';
  const targetUrl =
    rawUrl && rawUrl.startsWith('/') && !rawUrl.startsWith('//')
      ? rawUrl
      : action === 'cskh'
        ? '/?open=cskh'
        : action === 'privileges'
          ? '/?open=privileges'
          : '/?open=notifications';

  const clearBadge =
    self.navigator && typeof self.navigator.clearAppBadge === 'function'
      ? self.navigator.clearAppBadge().catch(() => undefined)
      : Promise.resolve();

  event.waitUntil(
    Promise.all([
      clearBadge,
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            if ('focus' in client) {
              client.postMessage({
                type: 'NOTIFICATION_CLICK',
                action,
                url: targetUrl,
              });
              return client.focus();
            }
          }
          if (self.clients.openWindow) {
            return self.clients.openWindow(targetUrl);
          }
          return undefined;
        }),
    ]),
  );
});
