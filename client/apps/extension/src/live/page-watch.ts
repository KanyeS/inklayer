/** What the live session does as the page changes under it. */
export interface PageWatchers {
  /** Often: a single-page app may have changed the address, or replaced parts of html. */
  tick(): void;
  /** Now and then, and when the tab comes back into view. */
  refresh(): void;
  /** The page's DOM changed. */
  mutated(): void;
  /** Escape was pressed. */
  escape(): void;
}

/** Follows the page with timers, listeners and a MutationObserver, until `signal` aborts. */
export function watchPage(
  signal: AbortSignal,
  watchers: PageWatchers,
  timing: { tickMs: number; refreshMs: number },
): void {
  const tick = setInterval(() => watchers.tick(), timing.tickMs);
  const refresh = setInterval(() => watchers.refresh(), timing.refreshMs);
  document.addEventListener("visibilitychange", () => watchers.refresh(), { signal });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") watchers.escape();
    },
    { signal },
  );
  const observer = new MutationObserver(() => watchers.mutated());
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  signal.addEventListener("abort", () => {
    clearInterval(tick);
    clearInterval(refresh);
    observer.disconnect();
  });
}
