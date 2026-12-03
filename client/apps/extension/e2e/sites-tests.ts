/**
 * End-to-end sweep: the launcher on a wide range of real sites, each picked for something that tends to trip up
 * extensions. For every site, the server says it has comments, and the test checks that the launcher shows by itself:
 * on the page, drawn, inside the window, not hidden by the site's styles, and not covered by anything of the site's.
 *
 * Run with `pnpm e2e:sites` (after `pnpm build`). E2E_SITES=url,url,… sweeps your own list instead. Failures
 * leave a screenshot in e2e-work/screens/, and a summary of every site is printed at the end.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { Driver, Tab } from "./driver.ts";
import { FakeServer } from "./fake-server.ts";
import { Harness, sleep } from "./harness.ts";

/** Each site, and what makes it a hard case. */
export const SITES: [url: string, why: string][] = [
  ["https://www.reddit.com/", "single-page app, bot check redirect"],
  ["https://github.com/", "strict CSP, Turbo page swaps"],
  ["https://www.youtube.com/", "Web Components, Trusted Types, single-page app"],
  ["https://www.google.com/", "Trusted Types, consent redirect"],
  ["https://x.com/", "strict CSP, login wall, single-page app"],
  ["https://www.facebook.com/", "login wall, heavy DOM churn"],
  ["https://www.instagram.com/", "login wall, single-page app"],
  ["https://www.linkedin.com/", "auth wall, strict CSP"],
  ["https://www.amazon.com/", "bot checks, huge DOM"],
  ["https://stackoverflow.com/", "Cloudflare challenge"],
  ["https://www.wikipedia.org/", "plain, the baseline"],
  ["https://en.wikipedia.org/wiki/Web_browser", "long article, lots of links"],
  ["https://news.ycombinator.com/", "table layout, almost no CSS"],
  ["https://developer.mozilla.org/en-US/", "docs site, strict CSP"],
  ["https://www.nytimes.com/", "paywall and consent overlays"],
  ["https://www.bbc.com/", "cookie banner overlay"],
  ["https://www.cnn.com/", "ads, autoplay video, heavy scripts"],
  ["https://www.apple.com/", "scroll effects, full-height sections"],
  ["https://www.microsoft.com/", "consent banner, redirects by locale"],
  ["https://www.netflix.com/", "full-screen hero, login funnel"],
  ["https://www.twitch.tv/", "live video, single-page app"],
  ["https://discord.com/", "marketing site with app redirects"],
  ["https://www.notion.so/", "single-page app, its own editor"],
  ["https://www.figma.com/", "marketing site, canvas app links"],
  ["https://www.google.com/maps", "full-window canvas, everything absolutely placed"],
  ["https://codepen.io/", "iframes everywhere"],
  ["https://www.ebay.com/", "bot checks, big DOM"],
  ["https://www.cloudflare.com/", "Cloudflare's own CSP and headers"],
  ["https://web.dev/", "Google's strict CSP and Trusted Types"],
  ["https://www.w3.org/", "old-fashioned standards site"],
  ["http://info.cern.ch/", "plain HTTP, the first website"],
  ["https://example.com/", "tiny page, almost empty body"],
];

/** What the test sees of the launcher. Its insides are in a closed shadow root, so it looks at the host element. */
interface Seen {
  url: string;
  title: string;
  host: boolean;
  connected?: boolean;
  width?: number;
  height?: number;
  inWindow?: boolean;
  hidden?: string | null;
  coveredBy?: string | null;
}

const LOOK = `(() => {
  const seen = { url: location.href, title: document.title.slice(0, 60), host: false };
  const h = document.querySelector("inklayer-live");
  if (!h) return seen;
  const b = h.getBoundingClientRect();
  const s = getComputedStyle(h);
  const hidden = s.display === "none" ? "display:none" : s.visibility !== "visible" ? "visibility:" + s.visibility
    : Number(s.opacity) === 0 ? "opacity:0" : null;
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const top = document.elementFromPoint(cx, cy);
  const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "")
    + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/)[0] : "");
  return { ...seen, host: true, connected: h.isConnected, width: Math.round(b.width), height: Math.round(b.height),
    inWindow: cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight, hidden,
    coveredBy: top && top !== h ? name(top) : null };
})()`;

/** The browser's own error pages, shown when a site refuses to load. Extensions never run on them. */
const BROWSER_ERROR_PAGE = /^(chrome-error:|about:neterror|about:certerror)/;

/** Why the launcher isn't usable, or null if it is. */
function problem(seen: Seen | undefined): string | null {
  if (!seen) return "the page never settled";
  if (!seen.host) return "no launcher on the page";
  if (!seen.connected) return "launcher detached";
  if (!seen.width || !seen.height) return "launcher has no size";
  if (seen.hidden) return `hidden by the site (${seen.hidden})`;
  if (!seen.inWindow) return "launcher outside the window";
  if (seen.coveredBy) return `covered by the site's <${seen.coveredBy}>`;
  return null;
}

/** The site's host, and its path unless it's the home page. */
function label(url: string): string {
  const { host, pathname } = new URL(url);
  return pathname === "/" ? host : host + pathname;
}

/** " → https://other.site" when the site sent the browser to another site. */
function redirect(url: string, seen: Seen | undefined): string {
  const landed = seen?.url ? new URL(seen.url).origin : null;
  return landed && landed !== new URL(url).origin ? ` → ${landed}` : "";
}

function sitesFromEnv(): [string, string][] {
  const list = process.env.E2E_SITES?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list?.length ? list.map((url) => [url, "from E2E_SITES"]) : SITES;
}

export function siteTests(browser: string, launch: () => Promise<Driver>): void {
  const sites = sitesFromEnv();

  describe(`${browser}: the launcher across ${sites.length} sites`, () => {
    const server = new FakeServer();
    let driver: Driver;
    let harness: Harness;
    const summary: string[] = [];

    before(async () => {
      await server.start();
      server.originsWithComments = sites.map(([url]) => new URL(url).origin);
      driver = await launch();
      harness = new Harness(driver, server);
      await harness.signIn();
    });

    after(async () => {
      await driver?.close();
      server.stop();
      const count = (word: string) => summary.filter((l) => l.startsWith(word)).length;
      const head = `${browser}: ${count("ok")} fine, ${count("FAIL")} failed, ${count("skip")} skipped (of ${sites.length})`;
      process.stdout.write(`\n${head}\n${summary.map((line) => `  ${line}\n`).join("")}`);
    });

    const look = (tab: Tab) => tab.evaluate<Seen>(LOOK).catch(() => undefined);

    /** Looks until the launcher is usable, or `timeout` runs out; the last look either way. */
    async function watch(tab: Tab, timeout: number): Promise<Seen | undefined> {
      const start = Date.now();
      let seen: Seen | undefined;
      while (Date.now() - start < timeout) {
        seen = await look(tab);
        if (!problem(seen)) return seen;
        await sleep(500);
      }
      return seen;
    }

    /** Watches the site; if it redirected to another site (a consent or login page, a country site), that one has comments too. */
    async function settle(tab: Tab): Promise<Seen | undefined> {
      const seen = await watch(tab, 15_000);
      const landed = seen?.url ? new URL(seen.url).origin : null;
      if (!problem(seen) || !landed?.startsWith("http") || server.originsWithComments.includes(landed)) return seen;
      server.originsWithComments.push(landed);
      await harness.signIn(); // clears the cached list of sites
      await tab.reload();
      return watch(tab, 15_000);
    }

    /** A screenshot of a failure, in e2e-work/screens/. */
    async function keepScreenshot(tab: Tab, url: string): Promise<string> {
      const dir = path.resolve(import.meta.dirname, "../e2e-work/screens");
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, `${browser.toLowerCase()}-${new URL(url).host}.png`);
      await writeFile(file, await tab.screenshot()).catch(() => undefined);
      return file;
    }

    for (const [url, why] of sites) {
      test(`${label(url)} (${why})`, async (t) => {
        let tab = await driver.open(url);
        try {
          let seen = await settle(tab);
          // The page never answered at all. Headless Chromium sometimes wedges on a page that redirects as it loads
          // (neverssl.com did, about 1 load in 5, with or without the extension): try once more in a fresh tab.
          if (!seen) {
            await tab.close().catch(() => undefined);
            tab = await driver.open(url);
            seen = await settle(tab);
          }
          // The site refused the browser (x.com answers headless Chromium with an empty 403): the browser shows its own
          // error page, where no extension may run. Nothing to check.
          if (seen?.url && BROWSER_ERROR_PAGE.test(seen.url)) {
            summary.push(`skip ${url}: the site refused this browser (${seen.title || "error page"})`);
            t.skip("the site refused this browser");
            return;
          }
          const wrong = problem(seen);
          summary.push(`${wrong ? "FAIL" : "ok  "} ${url}${redirect(url, seen)}${wrong ? `: ${wrong}` : ""}`);
          if (wrong) {
            const file = await keepScreenshot(tab, url);
            assert.fail(`${wrong} on ${seen?.url ?? url} ("${seen?.title ?? ""}"). Screenshot: ${file}`);
          }
        } finally {
          await tab.close().catch(() => undefined);
        }
      });
    }
  });
}
