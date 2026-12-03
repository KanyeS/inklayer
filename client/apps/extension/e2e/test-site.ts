import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A site of the test's own, for runs that mustn't depend on the internet (CI). Served on 127.0.0.1, an origin of its
 * own apart from the fake Inklayer server (on localhost). It acts like a small single-page app: it builds its page with
 * script after load and swaps "pages" with history.pushState, as busy sites do.
 *
 * `sandboxed` serves it the way Inklayer serves hosted prototype sites: with a CSP sandbox and no allow-same-origin,
 * so the page runs in an opaque origin.
 */

/** The sandbox Inklayer puts hosted sites in (see the server's SiteFiles). */
export const SITE_SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>E2E test site</title>
<style>
  body { margin: 0; font: 16px system-ui, sans-serif; }
  header { position: sticky; top: 0; z-index: 10; background: #222; color: #fff; padding: 12px 16px; }
  main { padding: 16px; min-height: 200vh; }
</style></head>
<body>
<header><a href="/" style="color:#fff">Home</a> · <a href="/about" style="color:#fff" id="about">About</a></header>
<main id="app"></main>
<script>
  const app = document.getElementById("app");
  const show = () => { app.innerHTML = "<h1>" + (location.pathname === "/about" ? "About" : "Home") + "</h1>"
    + "<p>" + "Some text to comment on. ".repeat(40) + "</p>"; };
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    history.pushState(null, "", a.href);
    show();
  });
  addEventListener("popstate", show);
  setTimeout(show, 100);
</script>
</body>
</html>`;

export class TestSite {
  #server: Server | null = null;
  readonly #sandboxed: boolean;

  constructor(options: { sandboxed?: boolean } = {}) {
    this.#sandboxed = options.sandboxed ?? false;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.#server!.address() as AddressInfo).port}/`;
  }

  start(): Promise<void> {
    this.#server = createServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        ...(this.#sandboxed ? { "Content-Security-Policy": SITE_SANDBOX } : {}),
      });
      res.end(PAGE);
    });
    return new Promise((resolve) => this.#server!.listen(0, "127.0.0.1", () => resolve()));
  }

  stop(): void {
    this.#server?.close();
  }
}
