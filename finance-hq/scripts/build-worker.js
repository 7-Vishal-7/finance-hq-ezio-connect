import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";

const assets = (await readdir("dist/assets"))
  .sort()
  .map((file) => "/assets/" + file);
const shell = [
  "/index.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  ...assets,
];
const digest = createHash("sha256");
for (const path of shell) digest.update(await readFile("dist" + path));
const cache = "finance-hq-shell-" + digest.digest("hex").slice(0, 16);

await writeFile(
  "dist/sw.js",
  `
const CACHE = ${JSON.stringify(cache)};
const SHELL = ${JSON.stringify(shell)};
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("finance-hq-shell-") && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/" && !url.search) {
    event.respondWith(fetch(request).catch(() => caches.match("/index.html")));
  } else if (SHELL.includes(url.pathname) && !url.search) {
    event.respondWith(caches.match(request).then(response => response || fetch(request)));
  }
});
`,
);
