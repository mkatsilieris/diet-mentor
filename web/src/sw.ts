/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

/**
 * Service worker: caches the app shell (so it opens offline / instantly) and shows the push
 * reminders and encouragement the API sends.
 */
declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<PrecacheEntry | string> };

self.skipWaiting();
clientsClaim();
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// SPA routes fall back to index.html. Never for the API (incl. /api/auth/access/return, the way
// through the Cloudflare Access login) and never for Cloudflare's own /cdn-cgi/ pages, where Access
// sets its cookie after the login (/cdn-cgi/access/authorized) and ends the session
// (/cdn-cgi/access/logout). Answered from the cache, neither would ever happen.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/api\//, /^\/cdn-cgi\//] }),
);

interface PushData {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

self.addEventListener('push', (event) => {
  let data: PushData = { title: 'Diet Mentor', body: '', tag: 'mentor', url: '/' };
  try {
    data = { ...data, ...(event.data?.json() as Partial<PushData>) };
  } catch {
    data.body = event.data?.text() ?? '';
  }
  // A message with the tag of one still on the screen replaces it silently unless renotify is set
  // (TypeScript's DOM types do not know the option).
  const again = data.tag ? { renotify: true } : {};
  event.waitUntil(
    self.registration.showNotification(data.title, {
      ...again,
      body: data.body,
      tag: data.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: data.url ?? '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data as { url?: string } | undefined)?.url ?? '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.location.origin));
      if (open) {
        if ('navigate' in open) void open.navigate(url);
        return open.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
