"""Sync exact desktop frontend/ into docs/app/ for GitHub Pages (identical UI, web mode shim)."""
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "frontend")
DST = os.path.join(ROOT, "docs", "app")

os.makedirs(DST, exist_ok=True)

# 1. Copy static binary/css assets verbatim
for name in ["styles.css", "icon-192.png", "icon-512.png", "favicon.png", "web_shim.js", "studio_pro.js"]:
    shutil.copy2(os.path.join(SRC, name), os.path.join(DST, name))

# 2. Read version from version.json
import json
with open(os.path.join(ROOT, "version.json"), "r", encoding="utf-8") as f:
    version = json.load(f)["version"]

# 3. Transform index.html: rewrite /static/ -> ./ and inject supabase-js + jszip + web_shim.js
with open(os.path.join(SRC, "index.html"), "r", encoding="utf-8") as f:
    html = f.read()

html = html.replace('href="/manifest.json"', 'href="./manifest.json"')
html = html.replace('"/static/', '"./')
html = html.replace("'/static/", "'./")

shim_tags = (
    '  <script>window.__MUSIQUE_WEB_MODE__ = true;</script>\n'
    '  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js"></script>\n'
    '  <script src="https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js"></script>\n'
    f'  <script src="./web_shim.js?v={version}"></script>\n'
)
html = html.replace('  <script src="./app.js', shim_tags + '  <script src="./app.js')

with open(os.path.join(DST, "index.html"), "w", encoding="utf-8") as f:
    f.write(html)

# 4. Copy app.js and wrap direct media src assignments through window.__webResolveMediaUrl
with open(os.path.join(SRC, "app.js"), "r", encoding="utf-8") as f:
    js = f.read()

# Resolve <audio>/<video> URLs for /api/files/stem/ and /api/files/download/
js = re.sub(
    r'(\.src\s*=\s*)(`/api/files/(?:stem|download)/[^`]+`)',
    r'\1(window.__webResolveMediaUrl ? window.__webResolveMediaUrl(\2) : \2)',
    js,
)
js = re.sub(
    r'(src:\s*)(`/api/files/(?:stem|download)/[^`]+`)',
    r'\1(window.__webResolveMediaUrl ? window.__webResolveMediaUrl(\2) : \2)',
    js,
)
# Also register SW using relative path ./sw.js
js = js.replace('register("/sw.js"', 'register("./sw.js"')

with open(os.path.join(DST, "app.js"), "w", encoding="utf-8") as f:
    f.write(js)

# 5. Write manifest.json pointing to /musique/app/
manifest = {
    "name": "Musique",
    "short_name": "Musique",
    "description": "Musique no navegador — Comunidade, Chat e DAW multitrack.",
    "start_url": "/musique/app/",
    "scope": "/musique/app/",
    "display": "standalone",
    "orientation": "any",
    "background_color": "#0a0a0a",
    "theme_color": "#0a0a0a",
    "lang": "pt-BR",
    "icons": [
        {"src": "./icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
        {"src": "./icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
    ],
}
with open(os.path.join(DST, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)

# 6. Write sw.js with network-first cache: "no-store" so phone ALWAYS updates
sw = f'''const CACHE_NAME = "musique-web-v{version}";
const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./web_shim.js",
  "./app.js",
  "./studio_pro.js",
  "./manifest.json",
  "./favicon.png",
  "./icon-192.png",
  "./icon-512.png",
];
self.addEventListener("install", (event) => {{
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL)).catch(() => {{}}));
}});
self.addEventListener("activate", (event) => {{
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
}});
self.addEventListener("fetch", (event) => {{
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isShell = url.pathname.endsWith("/") || url.pathname.endsWith(".html") || url.pathname.endsWith(".js") || url.pathname.endsWith(".css") || url.pathname.endsWith("sw.js");
  event.respondWith(
    fetch(event.request, isShell ? {{ cache: "no-store" }} : undefined)
      .then((res) => {{
        if (res && res.status === 200) {{
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => {{}});
        }}
        return res;
      }})
      .catch(() => caches.match(event.request))
  );
}});
'''
with open(os.path.join(DST, "sw.js"), "w", encoding="utf-8") as f:
    f.write(sw)

print(f"Synced EXACT frontend/ -> docs/app/ (v{version})")
