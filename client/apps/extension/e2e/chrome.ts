import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { type CDPSession, chromium } from "playwright-core";
import { chromiumDriver } from "./chromium.ts";
import { type Driver, withSiteAccess, workDir } from "./driver.ts";

/**
 * Google Chrome, the browser people install (CHROME_BIN to pick one; `google-chrome` by default). Since Chrome 137 the
 * branded browser ignores --load-extension, so this starts Chrome itself and loads the Chrome build (dist/) through
 * the DevTools protocol (Extensions.loadUnpacked), which --enable-unsafe-extension-debugging allows. Playwright then
 * drives it over that same connection.
 */

const CHROME_BIN = process.env.CHROME_BIN ?? "google-chrome";

/**
 * Why Chrome can't be tested here, or null if it can. Chrome isn't always installed; CI sets CI=true, and there a
 * missing Chrome is a failure, not a reason to skip.
 */
export function chromeMissing(): string | null {
  if (spawnSync(CHROME_BIN, ["--version"]).status === 0 || process.env.CI) return null;
  return `Google Chrome isn't installed ("${CHROME_BIN}" didn't run): install it, or set CHROME_BIN.`;
}

/** Chrome writes the port it chose to DevToolsActivePort in its profile. */
async function devToolsPort(profile: string, chrome: ChildProcess): Promise<number> {
  for (let tries = 0; tries < 150; tries++) {
    if (chrome.exitCode !== null) throw new Error(`Chrome exited (${chrome.exitCode}).`);
    const file = await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    const port = Number(file.split("\n")[0]);
    if (port) return port;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Chrome never opened its DevTools port.");
}

export async function launchChrome(): Promise<Driver> {
  const extension = await withSiteAccess(path.resolve(import.meta.dirname, "../dist"));
  const profile = await workDir("chrome-");
  const args = [
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "--enable-unsafe-extension-debugging",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1280,800",
    "about:blank",
  ];
  if (process.env.E2E_HEADED !== "1") args.unshift("--headless=new");
  const chrome = spawn(CHROME_BIN, args, { stdio: "ignore" });
  const exited = new Promise((resolve) => chrome.once("exit", resolve));
  const waitForExit = (ms: number) => Promise.race([exited, new Promise((resolve) => setTimeout(resolve, ms))]);
  /** Shuts Chrome down (politely through `cdp` when there is one) and removes its profile and the extension copy. */
  const quit = async (cdp?: CDPSession) => {
    if (chrome.exitCode === null && cdp) {
      await cdp.send("Browser.close").catch(() => undefined);
      await waitForExit(10_000);
    }
    if (chrome.exitCode === null) {
      chrome.kill();
      await waitForExit(10_000);
    }
    // Chrome's helper processes can still be writing to the profile for a moment after it exits.
    const gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
    await rm(profile, gone).catch(() => undefined);
    await rm(extension, gone).catch(() => undefined);
  };

  let cdp: CDPSession | undefined;
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${await devToolsPort(profile, chrome)}`);
    cdp = await browser.newBrowserCDPSession();
    const { id } = (await cdp.send("Extensions.loadUnpacked" as never, { path: extension } as never)) as { id: string };
    const context = browser.contexts()[0]!;
    // The background has to be up before the popup's requests mean anything.
    const isOurs = (url: string) => url.startsWith(`chrome-extension://${id}/`);
    if (!context.serviceWorkers().some((w) => isOurs(w.url()))) {
      await context.waitForEvent("serviceworker", { predicate: (w) => isOurs(w.url()), timeout: 15_000 });
    }
    const session = cdp;
    return chromiumDriver(context, id, () => quit(session));
  } catch (error) {
    await quit(cdp);
    throw error;
  }
}
