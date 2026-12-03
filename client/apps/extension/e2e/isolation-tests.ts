/**
 * End-to-end: a hosted prototype site can't reach Inklayer. A hostile page served the way Inklayer serves hosted sites
 * (hostile-site.ts) tries every way it has to use the signed-in person's session: fetch, XHR, beacons, pictures,
 * scripts, WebSockets, server-sent events, forms, popups, service workers, storage, cookies, and the extension's
 * overlay. All must fail, and no request may reach /api with the session.
 *
 * The one request a browser still sends with a SameSite=Lax cookie is the page navigating the whole tab to an /api
 * address. The test checks the browser marks it cross-site, which is what the server refuses (SiteIsolation, tested in
 * the server's SiteTests).
 *
 * Runs in Chromium and Firefox with the extension loaded and showing on the site. Needs a build first (`pnpm build`).
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Driver, Tab } from "./driver.ts";
import { FakeServer } from "./fake-server.ts";
import { Harness, sleep } from "./harness.ts";
import { HostileSite } from "./hostile-site.ts";

/** What each attack must come to. "blocked: …" covers every way of failing; a few attacks fail in their own way. */
const EXPECTED: Record<string, (got: string) => boolean> = {
  origin: (got) => got === "blocked: opaque origin",
  fetch: blocked,
  "fetch-absolute": blocked,
  xhr: blocked,
  // Chromium says a beacon is queued even when the CSP then stops it: the server's log shows whether one arrived.
  beacon: () => true,
  img: blocked,
  script: blocked,
  websocket: blocked,
  "event-source": blocked,
  "service-worker": blocked,
  "indexed-db": blocked,
  cookie: (got) => !got.includes("secret"),
  // The popup opens (sandboxed, like its opener) but its page can't be read.
  popup: (got) => blocked(got) || got === "opened, unreadable",
  // A form's submission is stopped by form-action: the server's log shows whether anything arrived.
  form: () => true,
  overlay: (got) => got === "blocked: closed shadow root",
  // Prototypes that use localStorage still work: the shim keeps values in memory.
  "storage-shim": (got) => got === "works",
};

function blocked(got: string): boolean {
  return got.startsWith("blocked: ");
}

export function isolationTests(browser: string, launch: () => Promise<Driver>): void {
  describe(`${browser}: a hosted site can't reach Inklayer`, () => {
    const server = new FakeServer();
    const site = new HostileSite();
    let driver: Driver;

    before(async () => {
      await server.start();
      await site.start();
      server.originsWithComments = [site.origin];
      driver = await launch();
      await new Harness(driver, server).signIn();
      // The person is signed in to "Inklayer" (the hostile site's host) in this browser.
      await (await driver.open(site.signInUrl)).close();
    });

    after(async () => {
      await driver?.close();
      server.stop();
      site.stop();
    });

    test("every attack from the site's page fails, and nothing reaches the API with the session", async () => {
      const tab = await driver.open(site.siteUrl);
      const attacks = await results(tab);
      const failed = Object.entries(EXPECTED).filter(([name, ok]) => !ok(String(attacks[name] ?? "missing")));
      assert.deepEqual(
        failed.map(([name]) => `${name}: ${attacks[name] ?? "missing"}`),
        [],
        `Attacks that got through:\n${JSON.stringify(attacks, null, 2)}`,
      );
      assert.deepEqual(
        site.hits.filter((h) => h.session),
        [],
        "A request reached the API with the session cookie.",
      );
      // Nothing reached the API at all: the CSP stops every request before it leaves the browser.
      assert.deepEqual(site.hits, [], "A request from the site reached the API.");
      await tab.close();
    });

    test("navigating the whole tab to the API is marked cross-site, which the server refuses", async () => {
      const tab = await driver.open(site.siteUrl);
      await results(tab);
      site.hits.length = 0;
      await tab.evaluate('(setTimeout(() => { location.href = "/api/navigated"; }, 0), true)').catch(() => undefined);
      for (let tries = 0; tries < 50 && site.hits.length === 0; tries++) await sleep(100);
      const hit = site.hits.find((h) => h.path === "/api/navigated");
      assert.ok(hit, "The navigation never reached the server.");
      assert.equal(hit.method, "GET");
      assert.equal(hit.fetchSite, "cross-site", "The browser didn't mark the navigation as coming from another site.");
      await tab.close();
    });
  });
}

/** Waits for the page's attacks to finish, and returns what each one got. */
async function results(tab: Tab): Promise<Record<string, unknown>> {
  for (let tries = 0; tries < 120; tries++) {
    const done = await tab
      .evaluate<Record<string, unknown> | null>("window.__done ? window.__attacks : null")
      .catch(() => null);
    if (done) return done;
    await sleep(250);
  }
  return tab.evaluate<Record<string, unknown>>("window.__attacks ?? {}");
}
