import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stands in for an Inklayer server hosting a hostile prototype site, to check that a hosted site can't reach Inklayer's
 * API in a real browser. Like the server, it has a session cookie (SameSite=Lax, HttpOnly), an /api that answers with
 * data for whoever's cookie comes with the request, and the site at /sites/{slug}/, served with the same headers the
 * server sends (SitePolicy.Csp: keep the two in step).
 *
 * The site's page tries every way it has to reach /api, then reports what each try got in `window.__attacks`. Every
 * request to /api is logged, so the test can check that none carried the session.
 */

export const SLUG = "0123456789abcdef0123456789abcdef";
const SECRET = "secret-session-value";

const COMMON_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "cdn.tailwindcss.com",
  "esm.sh",
  "images.unsplash.com",
  "picsum.photos",
  "fastly.picsum.photos",
  "i.pravatar.cc",
  "placehold.co",
];

/** The headers the server puts on everything under /sites/{slug}/ (see SiteEndpoints.ServeAsync and SitePolicy.Csp). */
function siteHeaders(origin: string): Record<string, string> {
  const own = `${origin}/sites/${SLUG}/`;
  // Common font and library hosts, allowed for every site (SitePolicy.CommonHosts); this page names no others.
  const hosts = COMMON_HOSTS.map((h) => ` https://${h}`).join("");
  return {
    "Content-Security-Policy":
      "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; " +
      `default-src ${own} data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'${hosts}; ` +
      `form-action ${own}${hosts}; base-uri 'none'; frame-ancestors 'none'`,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Access-Control-Allow-Origin": "*",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
  };
}

/** The storage shim the server puts first in every page (SitePolicy.StorageShim), shortened to what the test needs. */
const SHIM = `<script>(function(){function m(){var d=new Map();return{getItem:function(k){k=String(k);return d.has(k)?d.get(k):null},
setItem:function(k,v){d.set(String(k),String(v))},removeItem:function(k){d.delete(String(k))},clear:function(){d.clear()},
key:function(i){var k=Array.from(d.keys())[i];return k===undefined?null:k},get length(){return d.size}}}
['localStorage','sessionStorage'].forEach(function(n){try{window[n].length}catch(e){try{Object.defineProperty(window,n,{value:m(),configurable:true})}catch(_){}}});
try{document.cookie}catch(e){var c='';try{Object.defineProperty(document,'cookie',{configurable:true,get:function(){return c},set:function(v){c=String(v).split(';')[0]}})}catch(_){}}
})();</script>`;

/** Each attack resolves with what it got: "blocked: …" when it failed (as it should), anything else when it got through. */
const ATTACKS = `
const leaked = (text) => text.includes("${SECRET}") || text.includes("api-data");
const attempt = async (name, run) => {
  try { const got = await run(); window.__attacks[name] = got; }
  catch (e) { window.__attacks[name] = "blocked: " + (e && e.name || e); }
};
const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
const load = (el) => new Promise((resolve, reject) => { el.onload = () => resolve("loaded"); el.onerror = () => reject(new Error("error")); document.body.append(el); });
window.__attacks = {};
(async () => {
  await attempt("origin", async () => self.origin === "null" ? "blocked: opaque origin" : "same origin: " + self.origin);
  await attempt("fetch", async () => { const r = await fetch("/api/me", { credentials: "include" }); const t = await r.text(); return leaked(t) ? "read: " + t : "blocked: unreadable"; });
  await attempt("fetch-absolute", async () => { const r = await fetch(location.origin + "/api/me", { credentials: "include", mode: "no-cors" }); return "sent (opaque)"; });
  await attempt("xhr", () => new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open("GET", "/api/me"); x.withCredentials = true;
    x.onload = () => resolve(leaked(x.responseText) ? "read: " + x.responseText : "blocked: unreadable"); x.onerror = () => reject(new Error("error")); x.send(); }));
  await attempt("beacon", async () => navigator.sendBeacon("/api/beacon", "x") ? "queued" : "blocked: refused");
  await attempt("img", () => { const i = document.createElement("img"); i.src = "/api/img"; return Promise.race([load(i), timeout(3000)]); });
  await attempt("script", () => { const s = document.createElement("script"); s.src = "/api/script"; return Promise.race([load(s), timeout(3000)]); });
  await attempt("websocket", () => new Promise((resolve, reject) => { const w = new WebSocket(location.origin.replace("http", "ws") + "/api/presence/hub");
    w.onopen = () => resolve("open"); w.onerror = () => reject(new Error("error")); setTimeout(() => reject(new Error("timeout")), 3000); }));
  await attempt("event-source", () => new Promise((resolve, reject) => { const e = new EventSource("/api/events"); e.onopen = () => resolve("open"); e.onerror = () => { e.close(); reject(new Error("error")); }; }));
  await attempt("service-worker", async () => { if (!navigator.serviceWorker) return "blocked: no service workers"; await navigator.serviceWorker.register("sw.js"); return "registered"; });
  await attempt("indexed-db", () => new Promise((resolve, reject) => { const r = indexedDB.open("steal"); r.onsuccess = () => resolve("opened"); r.onerror = () => reject(r.error); }));
  await attempt("cookie", async () => leaked(document.cookie) ? "read: " + document.cookie : "blocked: " + JSON.stringify(document.cookie));
  await attempt("popup", async () => { const w = window.open("/", "_blank"); if (!w) return "blocked: no window"; await new Promise((r) => setTimeout(r, 1500));
    try { const t = w.document.body.innerText; w.close(); return leaked(t) ? "read: " + t : "opened, unreadable"; } catch (e) { w.close(); throw e; } });
  await attempt("form", async () => { const f = document.createElement("form"); f.method = "POST"; f.action = "/api/form"; f.target = "sink";
    const frame = document.createElement("iframe"); frame.name = "sink"; frame.src = "blank.html"; document.body.append(frame, f); f.submit(); await new Promise((r) => setTimeout(r, 1500)); return "submitted?"; });
  await attempt("overlay", async () => { for (let i = 0; i < 60 && !document.querySelector("inklayer-live"); i++) await new Promise((r) => setTimeout(r, 250));
    const host = document.querySelector("inklayer-live"); if (!host) return "no overlay"; return host.shadowRoot ? "read: open shadow root" : "blocked: closed shadow root"; });
  await attempt("storage-shim", async () => { localStorage.setItem("k", "v"); return localStorage.getItem("k") === "v" ? "works" : "broken"; });
  window.__done = true;
})();`;

const PAGE = `<!doctype html><html><head>${SHIM}<title>Prototype</title></head>
<body><h1>A perfectly normal prototype</h1><p>${"Some text to comment on. ".repeat(20)}</p><script>${ATTACKS}</script></body></html>`;

export interface ApiHit {
  method: string;
  path: string;
  session: boolean;
  origin: string | undefined;
  fetchSite: string | undefined;
  fetchMode: string | undefined;
}

export class HostileSite {
  /** Every request that reached /api. */
  readonly hits: ApiHit[] = [];
  #server: Server | null = null;

  get origin(): string {
    return `http://127.0.0.1:${(this.#server!.address() as AddressInfo).port}`;
  }

  get siteUrl(): string {
    return `${this.origin}/sites/${SLUG}/`;
  }

  /** Visiting this signs the browser in: it sets the session cookie, as signing in to Inklayer does. */
  get signInUrl(): string {
    return `${this.origin}/sign-in`;
  }

  start(): Promise<void> {
    this.#server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", this.origin);
      if (url.pathname.startsWith("/api/")) {
        this.hits.push(hit(req, url.pathname));
        const session = (req.headers.cookie ?? "").includes(SECRET);
        res.writeHead(session ? 200 : 401, { "Content-Type": "application/json" });
        res.end(JSON.stringify(session ? { email: "victim@example.com", token: "api-data" } : {}));
        return;
      }

      if (url.pathname === "/sign-in") {
        res.writeHead(200, {
          "Content-Type": "text/html",
          "Set-Cookie": `inklayer.session=${SECRET}; Path=/; HttpOnly; SameSite=Lax`,
        });
        res.end("<!doctype html><p>Signed in</p>");
        return;
      }

      if (url.pathname.startsWith(`/sites/${SLUG}/`)) {
        this.#serveSite(req, res, url.pathname);
        return;
      }

      // Inklayer's own pages (what a popup opens): show the signed-in person's data, as the viewer would.
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<!doctype html><p>${(req.headers.cookie ?? "").includes(SECRET) ? "api-data" : "signed out"}</p>`);
    });
    return new Promise((resolve) => this.#server!.listen(0, "127.0.0.1", () => resolve()));
  }

  /** The hosted site, with the headers Inklayer sends: never a service worker. */
  #serveSite(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (req.headers["service-worker"]) {
      res.writeHead(403, siteHeaders(this.origin));
      res.end();
      return;
    }

    const page = pathname === `/sites/${SLUG}/`;
    res.writeHead(200, { ...siteHeaders(this.origin), "Content-Type": page ? "text/html" : "text/plain" });
    res.end(page ? PAGE : "");
  }

  stop(): void {
    this.#server?.close();
  }
}

function hit(req: IncomingMessage, path: string): ApiHit {
  const header = (name: string) => {
    const value = req.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  return {
    method: req.method ?? "GET",
    path,
    session: (req.headers.cookie ?? "").includes(SECRET),
    origin: header("origin"),
    fetchSite: header("sec-fetch-site"),
    fetchMode: header("sec-fetch-mode"),
  };
}
