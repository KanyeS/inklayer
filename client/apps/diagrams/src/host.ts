/**
 * What mermaid expects from its host that a bare JavaScript engine (the server's V8, through ClearScript) doesn't have.
 * Imported before mermaid, so mermaid finds these as it loads. Where the host has the real thing (Node, a browser), that's
 * kept.
 */

import DOMPurify from "dompurify";

const host = globalThis as Record<string, unknown>;

const quiet = () => {};
host.console ??= { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet, trace: quiet };

// Timers run as soon as the current work is done: parsing never waits for real time.
host.setTimeout ??= (work: (...args: unknown[]) => void, _ms?: number, ...args: unknown[]) => {
  void Promise.resolve().then(() => work(...args));
  return 0;
};
host.clearTimeout ??= quiet;
host.queueMicrotask ??= (work: () => void) => void Promise.resolve().then(work);

/** Deep copies of the plain data mermaid clones (its settings and parsed diagrams). */
function clone<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof RegExp) return new RegExp(value.source, value.flags) as T;
  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [k, v] of value) copy.set(clone(k, seen), clone(v, seen));
    return copy as T;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const v of value) copy.add(clone(v, seen));
    return copy as T;
  }
  const copy = (Array.isArray(value) ? [] : {}) as Record<string, unknown>;
  seen.set(value, copy);
  for (const key of Object.keys(value)) copy[key] = clone((value as Record<string, unknown>)[key], seen);
  return copy as T;
}
host.structuredClone ??= clone;

// DOMPurify needs a page. Nothing is drawn here, only parsed, so there's nothing to sanitise: its hooks do nothing and
// text passes through. (The viewer, which does draw, has the real DOMPurify.)
const purify = DOMPurify as unknown as Record<string, unknown>;
if (typeof purify.addHook !== "function") {
  for (const name of ["addHook", "removeHook", "removeHooks", "removeAllHooks", "setConfig", "clearConfig"]) {
    purify[name] = quiet;
  }
  purify.sanitize = (text: unknown) => String(text);
}
