import { rm } from "node:fs/promises";
import path from "node:path";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { asJson, type Driver, inTime, NAVIGATION_TIMEOUT_MS, type Tab, withSiteAccess, workDir } from "./driver.ts";

/** Chromium through Playwright, with the Chrome build (dist/) loaded unpacked. */

function tab(page: Page): Tab {
  return {
    evaluate: async <T>(expression: string) => JSON.parse(await inTime(page.evaluate<string>(asJson(expression)))) as T,
    reload: async () => {
      await page.reload({ waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS }).catch(() => undefined);
    },
    screenshot: () => page.screenshot(),
    close: () => page.close(),
  };
}

export async function launchChromium(): Promise<Driver> {
  const extension = await withSiteAccess(path.resolve(import.meta.dirname, "../dist"));
  const profile = await workDir("chromium-");
  const context: BrowserContext = await chromium.launchPersistentContext(profile, {
    channel: "chromium", // the full browser: the headless shell can't run extensions
    headless: process.env.E2E_HEADED !== "1",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 800 },
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);

  return {
    open: async (url) => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS }).catch(() => undefined);
      return tab(page);
    },
    extension: () => tab(popup),
    close: async () => {
      await context.close();
      await rm(profile, { recursive: true, force: true });
      await rm(extension, { recursive: true, force: true });
    },
  };
}
