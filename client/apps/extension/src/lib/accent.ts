import { applyAccent } from "@pinmeld/ui/lib/accent";

/**
 * The server's accent colour (chosen by its administrators) in the extension: the background reads it from the server
 * and keeps it in storage; the popup and its pages follow it there, and the panel on pages gets it with its start-up
 * data. Null (or nothing stored) is the built-in violet.
 */

/** Where the accent is kept in chrome.storage.local. */
export const ACCENT_KEY = "accent";

/** The accent last read from the server. */
export async function storedAccent(): Promise<string | null> {
  const value = (await chrome.storage.local.get(ACCENT_KEY))[ACCENT_KEY];
  return typeof value === "string" ? value : null;
}

/** Keeps an extension page (the popup, the Improve setup) in the server's accent, now and as it changes. */
export function followAccent(): void {
  void storedAccent().then((accent) => applyAccent(accent));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && ACCENT_KEY in changes)
      applyAccent(changes[ACCENT_KEY]?.newValue as string | null | undefined);
  });
}
