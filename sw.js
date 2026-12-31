// 앱 파일을 기기에 저장해 두고 오프라인에서도 연다.
// 저장된 파일로 바로 열고, 뒤에서 새 파일을 받아 다음에 열 때 반영한다.
const CACHE = "voca-v3";
const SHELL = [
  "index.html", "style.css", "words.js", "examples.js", "core.js", "app.js", "sync.js", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("voca-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const BASE = new URL("./", self.location).href;
self.addEventListener("fetch", (e) => {
  const url = e.request.url.split(/[?#]/)[0];
  const path = url === BASE ? "index.html" : url.slice(BASE.length);
  if (e.request.method !== "GET" || !url.startsWith(BASE) || !SHELL.includes(path)) return; // PDF 등은 그대로 통신

  const fresh = fetch(path, { cache: "no-cache" }).then(async (res) => {
    if (res.ok) await (await caches.open(CACHE)).put(path, res.clone());
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(caches.open(CACHE).then((c) => c.match(path)).then((hit) => hit || fresh));
});
