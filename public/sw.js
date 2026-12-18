// Vite replaces these defaults with a build hash and exact public file names.
const cacheName = 'temu-public-__REVISION__'
const files = ['/temu.svg', '/temu-192.png', '/temu-512.png', '/manifest.webmanifest' /* assets */]
const assets = new Set(files.map(path => new URL(path, self.location.origin).href))

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)))
})

// Defer activation until the previous version has no clients. Never reload a form.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('temu-public-') && key !== cacheName)
      .map(key => caches.delete(key))
  )))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !assets.has(request.url) || request.headers.has('authorization')) return
  event.respondWith(caches.match(request, { cacheName }).then(hit => hit ?? fetch(request)))
})
