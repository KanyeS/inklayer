/**
 * Mermaid, for everything that draws a diagram: the reading view, the editor's previews, exports and boards made from
 * flowcharts. Mermaid's settings are global, so every use goes through one queue here, each with the settings it needs.
 *
 * Diagrams are drawn in the page's own colours (Mermaid's "base" theme, fed from the theme's CSS variables) with the
 * ELK layout, and redrawn when the theme changes. A diagram's own front matter or %%{init}%% can still override any of it.
 *
 * Safety: Mermaid runs in its strict security mode, which escapes labels and sanitises the SVG it makes.
 */

import type { Mermaid, MermaidConfig } from "mermaid";
import { cleanLabel, type DiagramGraph, type GraphDirection } from "./diagramGraph";

let loading: Promise<Mermaid> | null = null;
const load = () => {
  loading ??= import("mermaid").then((m) => m.default);
  return loading;
};

/** Mermaid's work, one piece at a time (its settings are global). */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

/* ------------------------------------------------------------------ colours */

const isDark = () => document.documentElement.classList.contains("dark");

let probe: CanvasRenderingContext2D | null = null;

/** A CSS colour (oklch, with alpha, anything the browser knows) as #rrggbb, painted over `under`. */
function toRgb(color: string, under = "#ffffff"): [number, number, number] {
  probe ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", {
    willReadFrequently: true,
  });
  if (!probe) return [128, 128, 128];
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = under;
  probe.fillRect(0, 0, 1, 1);
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

const hex = (rgb: [number, number, number]) => `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;

/** `a` with `amount` (0–1) of `b` mixed in. */
const mix = (a: [number, number, number], b: [number, number, number], amount: number): [number, number, number] =>
  [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as [number, number, number];

/**
 * Which colours to draw in: the page's own ("page", following light/dark), or always the light theme ("light", for
 * exports and printing, whatever the reader's theme is).
 */
export type DiagramTheme = "page" | "light";

/** The light theme's variables (the stylesheets' :root rule), read even while the page is dark. */
export function lightTokens(): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another site's stylesheet
    }
    const visit = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        if (rule instanceof CSSStyleRule && rule.selectorText === ":root") {
          for (const name of Array.from(rule.style)) {
            if (name.startsWith("--")) tokens[name] = rule.style.getPropertyValue(name).trim();
          }
        } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
          // @layer and @media blocks (Tailwind puts the theme in a layer).
          visit((rule as CSSGroupingRule).cssRules);
        }
      }
    };
    visit(rules);
  }
  return tokens;
}

/** The theme's CSS variables, as read now. Changes when the theme does. */
function themeSource(theme: DiagramTheme = "page"): Record<string, string> {
  const light = theme === "light";
  const style = getComputedStyle(document.documentElement);
  const tokens = light ? lightTokens() : null;
  const dark = !light && isDark();
  const read = (name: string, fallback: string) =>
    (tokens ? tokens[name] : style.getPropertyValue(name).trim()) || fallback;
  return {
    background: read("--background", dark ? "#18181b" : "#ffffff"),
    foreground: read("--foreground", dark ? "#fafafa" : "#18181b"),
    primary: read("--primary", "#6d28d9"),
    muted: read("--muted", dark ? "#27272a" : "#f4f4f5"),
    mutedForeground: read("--muted-foreground", "#71717a"),
    border: read("--border", dark ? "#3f3f46" : "#e4e4e7"),
    font: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
    dark: String(dark),
  };
}

const themeCache = new Map<DiagramTheme, { key: string; vars: Record<string, string | boolean> }>();

/** Mermaid's theme variables for the page's theme (or the light one). */
function themeVariables(theme: DiagramTheme = "page"): { key: string; vars: Record<string, string | boolean> } {
  const source = themeSource(theme);
  const key = JSON.stringify(source);
  const cached = themeCache.get(theme);
  if (cached?.key === key) return cached;
  const bg = toRgb(source.background!);
  const fg = toRgb(source.foreground!, hex(bg));
  // Dark themes' primary is deep: lighten it so boxes' edges still show against the background.
  const base = toRgb(source.primary!, hex(bg));
  const primary = source.dark === "true" ? mix(base, [255, 255, 255], 0.4) : base;
  const muted = toRgb(source.muted!, hex(bg));
  const line = toRgb(source.mutedForeground!, hex(bg));
  const border = toRgb(source.border!, hex(bg));
  const amber: [number, number, number] = [245, 158, 11];
  const node = hex(mix(bg, primary, source.dark === "true" ? 0.16 : 0.1));
  const nodeBorder = hex(mix(bg, primary, 0.55));
  const vars = {
    darkMode: source.dark === "true",
    // Flat, like the rest of the page: no glow or shadow under boxes.
    dropShadow: "none",
    nodeShadow: false,
    fontFamily: source.font!,
    fontSize: "15px",
    background: hex(bg),
    textColor: hex(fg),
    primaryColor: node,
    primaryTextColor: hex(fg),
    primaryBorderColor: nodeBorder,
    secondaryColor: hex(muted),
    secondaryTextColor: hex(fg),
    secondaryBorderColor: hex(border),
    tertiaryColor: hex(mix(bg, fg, 0.04)),
    tertiaryTextColor: hex(fg),
    tertiaryBorderColor: hex(border),
    lineColor: hex(line),
    mainBkg: node,
    nodeBorder,
    nodeTextColor: hex(fg),
    clusterBkg: hex(mix(bg, fg, 0.03)),
    clusterBorder: hex(border),
    titleColor: hex(fg),
    edgeLabelBackground: hex(bg),
    noteBkgColor: hex(mix(bg, amber, 0.16)),
    noteBorderColor: hex(mix(bg, amber, 0.55)),
    noteTextColor: hex(fg),
    actorBkg: node,
    actorBorder: nodeBorder,
    actorTextColor: hex(fg),
    actorLineColor: hex(line),
    signalColor: hex(fg),
    signalTextColor: hex(fg),
    labelBoxBkgColor: node,
    labelBoxBorderColor: nodeBorder,
    labelTextColor: hex(fg),
    loopTextColor: hex(fg),
    activationBkgColor: hex(mix(bg, primary, 0.2)),
    activationBorderColor: nodeBorder,
    sequenceNumberColor: hex(bg),
  };
  const result = { key, vars };
  themeCache.set(theme, result);
  return result;
}

/** The theme's background, for exported pictures. */
export function diagramBackground(theme: DiagramTheme = "page"): string {
  return String(themeVariables(theme).vars.background);
}

function settings(exportable: boolean, theme: DiagramTheme = "page"): MermaidConfig {
  const { vars } = themeVariables(theme);
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: vars,
    fontFamily: String(vars.fontFamily),
    layout: "elk",
    // Errors are shown by us, next to the diagram's text, not drawn into the page by mermaid.
    suppressErrorRendering: true,
    // Exports use SVG text rather than HTML labels, so they work as pictures and in other apps.
    htmlLabels: !exportable,
    flowchart: { htmlLabels: !exportable },
  };
}

/* ------------------------------------------------------------------ drawing */

/** Why a diagram couldn't be drawn: a short summary, the line it's on (in the diagram's text, from 1), and details. */
export class DiagramError extends Error {
  constructor(
    message: string,
    readonly line: number | null,
    readonly detail: string,
  ) {
    super(message);
  }
}

/** Mermaid's error, made readable: which line, what went wrong, and a shorter list of what it expected. */
export function describeError(e: unknown): DiagramError {
  if (e instanceof DiagramError) return e;
  const raw = e instanceof Error ? e.message : String(e);
  const hash = (e as { hash?: { loc?: { first_line?: number } } } | null)?.hash;
  const lineMatch = /\bline (\d+)/i.exec(raw);
  let line = lineMatch ? Number(lineMatch[1]) : (hash?.loc?.first_line ?? null);
  if (/No diagram type detected/i.test(raw)) {
    return new DiagramError(
      "Start with the kind of diagram, such as flowchart LR, sequenceDiagram or gantt.",
      1,
      raw.split("\n")[0] ?? raw,
    );
  }
  // "Expecting 'A', 'B', … got 'C'": keep the first few.
  const detail = raw
    .replace(/Expecting ((?:'[^']*',?\s*){7,}), got/g, (_m, list: string) => {
      const items = list.match(/'[^']*'/g) ?? [];
      return `Expecting one of ${items.slice(0, 6).join(", ")} …, got`;
    })
    .trim();
  if (line !== null && (!Number.isFinite(line) || line < 1)) line = null;
  return new DiagramError(summarise(detail), line, detail);
}

/** Why `source` can't be drawn, from mermaid's error `e`, with the line kept inside the diagram's text. */
export function diagramProblem(source: string, e: unknown): DiagramError {
  const error = describeError(e);
  // Mermaid reads one line past the end when something is left open: point at the last line instead.
  const lines = source.replace(/\n+$/, "").split("\n").length;
  return error.line !== null && error.line > lines ? new DiagramError(error.message, lines, error.detail) : error;
}

/**
 * One readable line from mermaid's message. Its parse errors start "Parse error on line 3:" (we show the line anyway)
 * and end with what it expected and what it found instead, so that's what to say.
 */
function summarise(detail: string): string {
  const lines = detail
    .split("\n")
    .map((l) => l.trim().replace(/^Error:\s*/, ""))
    .filter(Boolean);
  const got = lines.find((l) => /^Expecting\b.*\bgot\b/.test(l));
  if (got) {
    const found = /\bgot '([^']*)'/.exec(got)?.[1];
    if (!found) return got;
    if (found === "EOF") return "didn't expect the end of the diagram here (something isn't finished)";
    // Some of mermaid's parsers name tokens by number, which means nothing to people.
    if (/^\d+$/.test(found)) return "couldn't read this line: is a bracket or quote left open?";
    return `didn't expect "${tokenName(found)}" here`;
  }
  const meaningful = lines.filter((l) => !/^Parse error on line \d+:?$/i.test(l) && !/^[.-]*\^?$/.test(l));
  return (meaningful[0] ?? lines[0] ?? "This isn't a diagram mermaid knows.").replace(/^Parsing failed:\s*/i, "");
}

/** Mermaid's names for some tokens, as the characters people typed. */
function tokenName(token: string): string {
  const names: Record<string, string> = {
    PS: "(",
    PE: ")",
    SQS: "[",
    SQE: "]",
    DIAMOND_START: "{",
    DIAMOND_STOP: "}",
    PIPE: "|",
    TAGSTART: "<",
    TAGEND: ">",
    MINUS: "-",
    AMP: "&",
    COLON: ":",
    SEMI: ";",
    NEWLINE: "a new line",
  };
  return names[token] ?? token.toLowerCase();
}

/** Drawn diagrams (or why they couldn't be), by theme, purpose and text. Kept small: the oldest go first. */
const drawn = new Map<string, Promise<string>>();
const MAX_DRAWN = 150;
let drawCount = 0;

/**
 * The diagram as SVG, in the page's theme (or always light, `theme: "light"`). `exportable` uses SVG text instead of HTML
 * labels, for copying and pictures.
 * Throws a DiagramError when it can't be drawn.
 */
export function renderDiagram(
  source: string,
  { exportable = false, theme = "page" }: { exportable?: boolean; theme?: DiagramTheme } = {},
): Promise<string> {
  const key = `${themeVariables(theme).key}\n${exportable}\n${source}`;
  const known = drawn.get(key);
  if (known) return known;
  const result = serial(async () => {
    const mermaid = await load();
    mermaid.initialize(settings(exportable, theme));
    try {
      await mermaid.parse(source);
      const { svg } = await mermaid.render(`doc-diagram-${++drawCount}`, source);
      return svg;
    } catch (e) {
      throw diagramProblem(source, e);
    }
  });
  drawn.set(key, result);
  if (drawn.size > MAX_DRAWN) drawn.delete(drawn.keys().next().value!);
  return result;
}

/* ------------------------------------------------------------------ theme changes */

const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;
let lastTheme = "";

/** Calls `listener` when the page's theme changes (light/dark), so diagrams can be redrawn. Returns a stop function. */
export function onDiagramThemeChange(listener: () => void): () => void {
  themeListeners.add(listener);
  if (!themeObserver && typeof MutationObserver !== "undefined") {
    lastTheme = JSON.stringify(themeSource());
    themeObserver = new MutationObserver(() => {
      const now = JSON.stringify(themeSource());
      if (now === lastTheme) return;
      lastTheme = now;
      for (const l of [...themeListeners]) l();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0) {
      themeObserver?.disconnect();
      themeObserver = null;
    }
  };
}

/* ------------------------------------------------------------------ flowcharts as graphs */

interface FlowDb {
  getVertices(): Map<string, { id: string; text?: string; type?: string; labelType?: string }>;
  getEdges(): { id?: string; start: string; end: string; text: string; labelType?: string }[];
  getDirection?(): string | undefined;
}

/** A flowchart's boxes and arrows, for making a board of it. Null for other kinds of diagram. */
export function flowchartGraph(source: string): Promise<DiagramGraph | null> {
  return serial(async () => {
    const mermaid = await load();
    mermaid.initialize(settings(false));
    let diagram: Awaited<ReturnType<Mermaid["mermaidAPI"]["getDiagramFromText"]>>;
    try {
      diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
    } catch (e) {
      throw describeError(e);
    }
    if (!diagram.type.startsWith("flowchart")) return null;
    const db = diagram.db as unknown as FlowDb;
    const direction = (db.getDirection?.() ?? "TB").replace("TD", "TB");
    const nodes = [...db.getVertices().values()].map((v) => ({
      id: v.id,
      label: cleanLabel(v.text ?? v.id) || v.id,
      shape: v.type,
    }));
    const edges = db.getEdges().map((e) => ({ id: e.id, from: e.start, to: e.end, label: cleanLabel(e.text ?? "") }));
    return {
      direction: (["TB", "BT", "LR", "RL"].includes(direction) ? direction : "TB") as GraphDirection,
      nodes,
      edges,
    };
  });
}
