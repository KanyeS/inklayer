import assert from "node:assert/strict";
import type { Driver } from "./driver.ts";
import type { FakeServer } from "./fake-server.ts";

/** Talks to the extension the way its popup does: requests to the background, and its storage. */
export class Harness {
  readonly #driver: Driver;
  readonly #server: FakeServer;

  constructor(driver: Driver, server: FakeServer) {
    this.#driver = driver;
    this.#server = server;
  }

  /** Sends a popup request to the background, as the popup does. */
  async popupRequest<T>(type: string, extra: Record<string, unknown> = {}): Promise<T> {
    const response = await this.#driver
      .extension()
      .evaluate<{ ok: boolean; value?: T; error?: string }>(
        `chrome.runtime.sendMessage(${JSON.stringify({ type, ...extra })})`,
      );
    assert.ok(response.ok, `${type} failed: ${response.error}`);
    return response.value as T;
  }

  /**
   * Signs in to the fake server afresh, with a token that won't need refreshing during the test. Signing out first
   * clears the background's cached list of sites with comments; the state request (as when the popup opens) registers
   * the page scripts again.
   */
  async signIn(): Promise<void> {
    await this.popupRequest("signOut").catch(() => undefined);
    const tokens = { accessToken: "e2e", refreshToken: null, expiresAt: Date.now() + 3_600_000 };
    await this.#driver
      .extension()
      .evaluate(`chrome.storage.local.set(${JSON.stringify({ serverUrl: this.#server.url, tokens })})`);
    const state = await this.popupRequest<{ signedIn: boolean }>("state");
    assert.equal(state.signedIn, true);
    // The state request registers the page scripts without waiting for it: wait here.
    for (let tries = 0; (await this.registeredScripts()).length < 2; tries++) {
      assert.ok(tries < 50, "The page scripts were never registered.");
      await sleep(100);
    }
  }

  registeredScripts(): Promise<string[]> {
    return this.#driver
      .extension()
      .evaluate<string[]>("chrome.scripting.getRegisteredContentScripts().then((s) => s.map((x) => x.id).sort())");
  }

  notificationAlarm(): Promise<unknown> {
    return this.#driver
      .extension()
      .evaluate<unknown>('chrome.alarms.get("inklayer-notifications").then((a) => a ?? null)');
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
