/**
 * What you can do with a drawn diagram: open it full screen (to pan and zoom), play it step by step, copy it as SVG,
 * download it as a PNG or an animated GIF, copy its text, animate a flowchart's arrows (in the editor), and (where the app
 * offers it) turn a flowchart into a board. Plain DOM, so the viewer and the showcase
 * site share it, in the reading view and under the editor's diagrams alike.
 */

import {
  Check,
  Copy,
  createElement as createIcon,
  Download,
  FileCode,
  Film,
  type IconNode,
  LayoutDashboard,
  Maximize2,
  Pause,
  Play,
  Scan,
  Sparkles,
  StepBack,
  StepForward,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide";
import { diagramGif, diagramPng, svgSize } from "./diagramExport";
import { animateArrows, hasAnimatedArrows, isFlowchartSource, stopArrowAnimation } from "./diagramGraph";
import { canStep, planSteps } from "./diagramSteps";
import { type DiagramError, renderDiagram } from "./diagrams";

/** What the app around a diagram can do with it. */
export interface DiagramHooks {
  /** Makes a board of a flowchart's boxes and arrows (and opens it). Without it, there's no "Make a board". */
  toBoard?(source: string): Promise<void> | void;
}

function iconButton(icon: IconNode, label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "diagram-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(createIcon(icon));
  button.addEventListener("mousedown", (e) => e.preventDefault()); // keep the editor's selection
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(button);
  });
  return button;
}

/** Shows a tick on the button for a moment, or a short message in its tooltip. */
function flash(button: HTMLButtonElement, ok: boolean, message?: string) {
  const label = button.getAttribute("aria-label") ?? "";
  const icon = button.firstElementChild;
  if (ok) {
    const tick = createIcon(Check);
    if (icon) button.replaceChild(tick, icon);
    setTimeout(() => icon && tick.isConnected && button.replaceChild(icon, tick), 1400);
  }
  button.title = message ?? label;
  setTimeout(() => {
    button.title = label;
  }, 3000);
}

async function copyText(button: HTMLButtonElement, text: () => Promise<string> | string) {
  try {
    await navigator.clipboard.writeText(await text());
    flash(button, true, "Copied");
  } catch (e) {
    flash(button, false, `Couldn't copy: ${(e as Error).message}`);
  }
}

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function downloadPng(button: HTMLButtonElement, source: string) {
  try {
    save(await diagramPng(source), "diagram.png");
    flash(button, true, "Downloaded");
  } catch (e) {
    flash(button, false, `Couldn't make a picture: ${(e as Error).message}`);
  }
}

async function downloadGif(button: HTMLButtonElement, source: string, status?: HTMLElement) {
  if (button.disabled) return;
  button.disabled = true;
  if (status) status.textContent = "Making a GIF…";
  try {
    save(await diagramGif(source), "diagram.gif");
    if (status) status.textContent = "";
    flash(button, true, "Downloaded");
  } catch (e) {
    const message = `Couldn't make a GIF: ${(e as Error).message}`;
    if (status) status.textContent = message;
    flash(button, false, message);
  } finally {
    button.disabled = false;
  }
}

/** Whether a diagram can be played or exported as an animation. */
const canAnimate = (source: string) => canStep(source) || hasAnimatedArrows(source);

/**
 * The flowchart with every arrow animated, checked by mermaid: the same arrows, all animated. Arrows written in ways the
 * rewrite doesn't know (such as A & B --> C) would come out wrong, so then it asks for ids by hand instead.
 */
async function checkedAnimation(source: string): Promise<string> {
  const next = animateArrows(source);
  const fail = new Error(
    "Couldn't animate every arrow: give them ids by hand, like A e1@--> B, then e1@{ animate: true }.",
  );
  let svg: string;
  try {
    svg = await renderDiagram(next);
  } catch {
    throw fail;
  }
  // Every arrow mermaid drew (other than invisible ones) should now be animated.
  const links = [...svg.matchAll(/<path\b[^>]*class="([^"]*\bflowchart-link\b[^"]*)"/g)].map((m) => m[1]!);
  const visible = links.filter((c) => !c.includes("invisible"));
  if (visible.length === 0 || visible.some((c) => !c.includes("edge-animation-"))) throw fail;
  return next;
}

/**
 * Adds the diagram's buttons to `frame` (shown when it's hovered or focused), and opens the full-screen view when the
 * diagram is clicked. `frame` holds the drawn SVG.
 */
export function addDiagramTools(
  frame: HTMLElement,
  source: string,
  hooks: DiagramHooks = {},
  { editSource }: { editSource?: (next: string) => boolean } = {},
): void {
  frame.querySelector(":scope > .diagram-tools")?.remove();
  frame.classList.add("diagram-frame");
  const tools = document.createElement("div");
  tools.className = "diagram-tools";
  tools.setAttribute("role", "toolbar");
  tools.setAttribute("aria-label", "Diagram");

  const status = document.createElement("span");
  status.className = "diagram-status";
  status.setAttribute("aria-live", "polite");

  const open = (autoplay = false) => {
    const svg = frame.querySelector(":scope > svg");
    if (svg) openDiagramViewer(svg.outerHTML, source, { autoplay });
  };

  tools.append(
    status,
    iconButton(Maximize2, "Open full screen (pan and zoom)", () => open()),
  );
  if (canStep(source)) tools.append(iconButton(Play, "Play step by step", () => open(true)));
  if (editSource && isFlowchartSource(source)) {
    const animated = hasAnimatedArrows(source);
    tools.append(
      iconButton(Sparkles, animated ? "Stop animating the arrows" : "Animate the arrows", async (b) => {
        if (b.disabled) return;
        b.disabled = true;
        try {
          const next = animated ? stopArrowAnimation(source) : await checkedAnimation(source);
          if (!editSource(next)) status.textContent = "The diagram has changed: try again.";
        } catch (e) {
          status.textContent = (e as Error).message;
        } finally {
          b.disabled = false;
        }
      }),
    );
  }
  tools.append(
    iconButton(Copy, "Copy the diagram's text", (b) => void copyText(b, () => source)),
    iconButton(FileCode, "Copy as SVG", (b) => void copyText(b, () => renderDiagram(source, { exportable: true }))),
    iconButton(Download, "Download as PNG", (b) => void downloadPng(b, source)),
  );
  if (canAnimate(source)) {
    tools.append(iconButton(Film, "Download as animated GIF", (b) => void downloadGif(b, source, status)));
  }
  const toBoard = hooks.toBoard;
  if (toBoard && isFlowchartSource(source)) {
    tools.append(
      iconButton(LayoutDashboard, "Make a board of this flowchart", async (b) => {
        if (b.disabled) return;
        b.disabled = true;
        status.textContent = "Making a board…";
        try {
          await toBoard(source);
          status.textContent = "";
        } catch (e) {
          status.textContent = `Couldn't make a board: ${(e as Error).message}`;
        } finally {
          b.disabled = false;
        }
      }),
    );
  }
  frame.append(tools);

  const svg = frame.querySelector<SVGSVGElement>(":scope > svg");
  if (svg) {
    svg.classList.add("diagram-zoomable");
    svg.addEventListener("click", (e) => {
      // Mermaid links inside the diagram still work.
      if ((e.target as Element).closest("a")) return;
      open();
    });
  }
}

/** "Couldn't draw this diagram (line 3): …", with mermaid's full message under a toggle. */
export function diagramErrorNote(error: DiagramError): HTMLElement {
  const note = document.createElement("div");
  note.className = "mermaid-error";
  const summary = document.createElement("p");
  summary.textContent = `Couldn't draw this diagram${error.line ? ` (line ${error.line})` : ""}: ${error.message}`;
  note.append(summary);
  if (error.detail && error.detail !== error.message) {
    const details = document.createElement("details");
    const more = document.createElement("summary");
    more.textContent = "Details";
    const text = document.createElement("pre");
    text.textContent = error.detail;
    details.append(more, text);
    note.append(details);
  }
  return note;
}

/* ------------------------------------------------------------------ full screen */

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

/** How long each step shows when playing. */
const PLAY_STEP_MS = 1300;

/**
 * Shows a diagram over the page, to pan (drag) and zoom (wheel, pinch, + and −), and to play step by step (space, ← and
 * →) where it can. `autoplay` starts playing at once. Esc or the X closes it.
 */
export function openDiagramViewer(markup: string, source: string, { autoplay = false } = {}): void {
  const before = document.activeElement as HTMLElement | null;
  const overlay = document.createElement("div");
  overlay.className = "diagram-viewer";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Diagram");
  overlay.tabIndex = -1;

  const stage = document.createElement("div");
  stage.className = "diagram-viewer-stage";
  const layer = document.createElement("div");
  layer.className = "diagram-viewer-layer";
  layer.innerHTML = markup;
  stage.append(layer);
  const svg = layer.querySelector("svg");
  const size = svg ? svgSize(svg) : { w: 800, h: 600 };
  if (svg) {
    svg.removeAttribute("style");
    svg.setAttribute("width", String(size.w));
    svg.setAttribute("height", String(size.h));
    svg.classList.remove("diagram-zoomable");
  }

  let zoom = 1;
  let x = 0;
  let y = 0;
  const zoomLabel = document.createElement("span");
  zoomLabel.className = "diagram-viewer-zoom";
  const apply = () => {
    layer.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  };
  const fit = () => {
    const box = stage.getBoundingClientRect();
    zoom = Math.min(2, Math.max(MIN_ZOOM, Math.min(box.width / size.w, box.height / size.h) * 0.92));
    x = (box.width - size.w * zoom) / 2;
    y = (box.height - size.h * zoom) / 2;
    apply();
  };
  /** Zooms by `factor`, keeping the point (px, py) in the stage where it is. */
  const zoomAt = (factor: number, px?: number, py?: number) => {
    const box = stage.getBoundingClientRect();
    const cx = px ?? box.width / 2;
    const cy = py ?? box.height / 2;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    x = cx - ((cx - x) * next) / zoom;
    y = cy - ((cy - y) * next) / zoom;
    zoom = next;
    apply();
  };

  stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const box = stage.getBoundingClientRect();
      // Pinches arrive as ctrl+wheel with small steps; plain wheels zoom too, gently.
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
      zoomAt(factor, e.clientX - box.left, e.clientY - box.top);
    },
    { passive: false },
  );
  let drag: { id: number; sx: number; sy: number; x: number; y: number } | null = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x, y };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    x = drag.x + e.clientX - drag.sx;
    y = drag.y + e.clientY - drag.sy;
    apply();
  });
  const endDrag = () => {
    drag = null;
    stage.classList.remove("dragging");
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener("dblclick", (e) => {
    const box = stage.getBoundingClientRect();
    zoomAt(2, e.clientX - box.left, e.clientY - box.top);
  });

  let stepping: ReturnType<typeof stepControls> | null = null;
  const close = () => {
    stepping?.stop();
    overlay.remove();
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", fit);
    before?.focus?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "+" || e.key === "=") zoomAt(1.25);
    else if (e.key === "-" || e.key === "_") zoomAt(0.8);
    else if (e.key === "0") fit();
    else if (stepping && (e.key === " " || e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      if (e.key === " ") stepping.toggle();
      else stepping.move(e.key === "ArrowRight" ? 1 : -1);
    }
  };

  const bar = document.createElement("div");
  bar.className = "diagram-viewer-bar";
  const closeButton = iconButton(X, "Close (Esc)", close);
  bar.append(
    iconButton(ZoomOut, "Zoom out (−)", () => zoomAt(0.8)),
    zoomLabel,
    iconButton(ZoomIn, "Zoom in (+)", () => zoomAt(1.25)),
    iconButton(Scan, "Fit to screen (0)", fit),
    iconButton(Copy, "Copy the diagram's text", (b) => void copyText(b, () => source)),
    iconButton(Download, "Download as PNG", (b) => void downloadPng(b, source)),
  );
  if (canAnimate(source)) bar.append(iconButton(Film, "Download as animated GIF", (b) => void downloadGif(b, source)));
  bar.append(closeButton);
  overlay.append(stage, bar);
  // Step by step, once the diagram's steps are known.
  if (svg && canStep(source)) {
    void planSteps(svg, source).then((plan) => {
      if (!plan || !overlay.isConnected) return;
      stepping = stepControls(plan);
      layer.classList.add("diagram-stepping");
      bar.prepend(stepping.element);
      if (autoplay) stepping.toggle();
    });
  }
  document.body.append(overlay);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", fit);
  fit();
  closeButton.focus();
}

/** Play, pause and step buttons for a diagram's steps, with "2 / 5". */
function stepControls(plan: Awaited<ReturnType<typeof planSteps>> & object) {
  let step: number | null = null;
  let timer = 0;
  const element = document.createElement("div");
  element.className = "diagram-viewer-steps";
  const label = document.createElement("span");
  label.className = "diagram-viewer-zoom";
  label.setAttribute("aria-live", "polite");
  const play = iconButton(Play, "Play step by step (space)", () => toggle());

  const render = () => {
    plan.show(step);
    label.textContent = step === null ? `${plan.count} steps` : `${step + 1} / ${plan.count}`;
    const playing = timer !== 0;
    play.replaceChildren(createIcon(playing ? Pause : Play));
    const text = playing ? "Pause (space)" : "Play step by step (space)";
    play.title = text;
    play.setAttribute("aria-label", text);
  };
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    render();
  };
  /** One step on or back. Back from the first step shows everything again; back from there does nothing. */
  const move = (by: number) => {
    clearInterval(timer);
    timer = 0;
    if (step === null) step = by > 0 ? 0 : null;
    else step = step + by < 0 ? null : Math.min(plan.count - 1, step + by);
    render();
  };
  const toggle = () => {
    if (timer) return stop();
    if (step === null || step >= plan.count - 1) step = 0;
    timer = window.setInterval(() => {
      if (step !== null && step < plan.count - 1) step++;
      if (step === plan.count - 1) {
        clearInterval(timer);
        timer = 0;
      }
      render();
    }, PLAY_STEP_MS);
    render();
  };

  element.append(
    iconButton(StepBack, "Step back (←)", () => move(-1)),
    play,
    iconButton(StepForward, "Step forward (→)", () => move(1)),
    label,
  );
  render();
  return { element, stop, move, toggle };
}
