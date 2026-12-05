import { ACCENT_KEY, storedAccent } from "./accent";
import { api } from "./api";

/** In the background: the server's accent colour, read from it and kept for the popup and pages (see ./accent). */

/** Reads the accent from the server and keeps it; the one kept before if the server can't be asked. */
export async function refreshAccent(): Promise<string | null> {
  try {
    const accent = (await api.get("/api/appearance")).accent ?? null;
    await chrome.storage.local.set({ [ACCENT_KEY]: accent });
    return accent;
  } catch {
    return storedAccent();
  }
}
