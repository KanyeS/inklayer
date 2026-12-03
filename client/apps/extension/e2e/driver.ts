import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** What the launcher tests need from a browser, so the same tests run in Chromium and Firefox. */

export interface Tab {
  /** Evaluates `expression` (which may be a promise) in the page; the result must survive JSON. */
  evaluate<T>(expression: string): Promise<T>;
  reload(): Promise<void>;
  /** A PNG of what the tab shows. */
  screenshot(): Promise<Buffer>;
  close(): Promise<void>;
}

export interface Driver {
  /**
   * Opens `url` in a new tab, waiting until its document is parsed, or NAVIGATION_TIMEOUT_MS at most: some sites never
   * finish, and the tab is still worth checking.
   */
  open(url: string): Promise<Tab>;
  /** An extension page (popup.html), where `chrome.*` is the extension's own API. */
  extension(): Tab;
  close(): Promise<void>;
}

export const NAVIGATION_TIMEOUT_MS = 30_000;
/** How long code run in a page may take: an evaluation caught by a navigation can otherwise wait forever. */
const EVALUATE_TIMEOUT_MS = 10_000;

/** `promise`, or a rejection after EVALUATE_TIMEOUT_MS. */
export function inTime<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The page didn't answer in time.")), EVALUATE_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Wraps an expression so its (awaited) value comes back as a JSON string, which both browsers return as-is. */
export function asJson(expression: string): string {
  return `(async () => JSON.stringify(await (${expression})) ?? "null")()`;
}

/**
 * Where the browsers' profiles and the extension copy go. Under the extension folder rather than the system temp
 * folder: Firefox installed as a snap can't see the system's /tmp.
 */
export async function workDir(prefix: string): Promise<string> {
  const root = path.resolve(import.meta.dirname, "../e2e-work");
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, prefix));
}

/**
 * A copy of a build with site access already granted: a test can't click the browser's permission prompt, so the
 * optional host permissions become required ones. Nothing else changes, apart from `extraBackground` when given.
 */
export async function withSiteAccess(build: string, extraBackground?: string): Promise<string> {
  const dir = await workDir("extension-");
  await cp(build, dir, { recursive: true });
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = ["<all_urls>"];
  delete manifest.optional_host_permissions;
  // Firefox's background is a list of scripts: a test may add one of its own.
  if (extraBackground && manifest.background.scripts) {
    await writeFile(path.join(dir, "e2e-background.js"), extraBackground);
    manifest.background.scripts.push("e2e-background.js");
  }
  await writeFile(manifestPath, JSON.stringify(manifest));
  return dir;
}
