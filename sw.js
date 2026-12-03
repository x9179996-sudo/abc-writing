const CACHE = "abc-v2-6";

const ZH_IDS = [
  "v_zhi", "v_heng", "v_xiexia", "v_xieshang", "v_banyuan", "v_dabanyuan",
  "v_wan", "v_hengzhe", "v_zhigou", "v_yuan", "v_banyuanxie", "v_wanwan",
  "v_xiawanshang", "v_hengwan", "v_wanzhi", "v_gong", "v_dian", "v_xiaowan", "v_zhiwan",
  "g_s0", "g_s1", "g_s2", "g_s3", "g_say",
  "w_start", "w_dir", "w_short", "w_off",
  "p_combo", "p_star", "p_again", "p_sticker"
];

const EN_IDS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

const PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  ...ZH_IDS.map((id) => `./audio/zh/${id}.mp3`),
  ...EN_IDS.map((ch) => `./audio/en/big_${ch}.mp3`),
  ...EN_IDS.map((ch) => `./audio/en/small_${ch.toLowerCase()}.mp3`)
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Google Fonts：執行時快取 (cache-first)
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        try {
          const res = await fetch(req);
          if (res && (res.ok || res.type === "opaque")) {
            cache.put(req, res.clone());
          }
          return res;
        } catch (e) {
          return new Response("", { status: 200, headers: { "Content-Type": "text/css" } });
        }
      })
    );
    return;
  }

  // 同源資源：優先讀預先快取，未命中則走網路（不快取 PDF、overview.html 等頁外檔）
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const fallback = await cache.match("./index.html");
          if (fallback) {
            try { return await fetch(req); } catch (e) { return fallback; }
          }
        }
        return fetch(req);
      })
    );
  }
});
