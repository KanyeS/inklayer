import { type EditorState, type Extension, RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { describeError, onDiagramThemeChange, renderDiagram } from "../diagrams";
import { addDiagramTools, type DiagramHooks, diagramErrorNote } from "../diagramTools";

/**
 * Diagrams drawn as you write them: under each ```mermaid block in the editor, its picture, redrawn a moment after typing
 * stops. While the text has a mistake, the last good picture stays, with what's wrong under it and the line marked.
 */

/** How long typing must pause before a diagram is redrawn. */
const REDRAW_DELAY_MS = 350;

export interface DiagramBlock {
  /** Start of the opening fence's line. */
  from: number;
  /** End of the closing fence's line. */
  to: number;
  /** Line number (from 1) of the opening fence. */
  line: number;
  source: string;
}

const OPEN = /^ {0,3}(`{3,}|~{3,})\s*mermaid\s*$/i;

/** The closed ```mermaid blocks in the text, as markdown-it reads them (the closing fence at least as long as the opening). */
export function findDiagramBlocks(doc: Text): DiagramBlock[] {
  const blocks: DiagramBlock[] = [];
  let open: { fence: string; line: number; from: number } | null = null;
  let other: string | null = null; // inside some other fenced block
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text);
      if (close && close[1]![0] === open.fence[0] && close[1]!.length >= open.fence.length) {
        const first = open.line + 1;
        const source = first <= n - 1 ? doc.sliceString(doc.line(first).from, doc.line(n - 1).to) : "";
        blocks.push({ from: open.from, to: line.to, line: open.line, source: `${source}\n` });
        open = null;
      }
      continue;
    }
    if (other) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text);
      if (close && close[1]![0] === other[0] && close[1]!.length >= other.length) other = null;
      continue;
    }
    const m = OPEN.exec(text);
    if (m) {
      open = { fence: m[1]!, line: n, from: line.from };
      continue;
    }
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(text);
    if (fence) other = fence[1]!;
  }
  return blocks;
}

/* ------------------------------------------------------------------ marking the line with a mistake */

/** Marks one line of a diagram block as wrong (`at`: the line's start), or clears the block's mark (`at` null). */
const markError = StateEffect.define<{ from: number; to: number; at: number | null }>({
  map: (v, changes) => ({
    from: changes.mapPos(v.from),
    to: changes.mapPos(v.to),
    at: v.at === null ? null : changes.mapPos(v.at),
  }),
});

const errorLine = Decoration.line({ class: "cm-diagram-error-line" });

const errorLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    let next = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(markError)) continue;
      const { from, to, at } = effect.value;
      next = next.update({
        filterFrom: from,
        filterTo: to,
        filter: () => false,
        add: at === null ? [] : [errorLine.range(at)],
      });
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Tells the editor which line (from 1, within the diagram's text) of the block ending at `blockEnd` is wrong. */
function reportError(view: EditorView, blockEnd: number, line: number | null) {
  const block = view.state.field(diagramBlocks).blocks.find((b) => b.to === blockEnd);
  if (!block) return;
  const doc = view.state.doc;
  const target = line === null ? null : block.line + line;
  const at = target !== null && target < doc.lineAt(block.to).number ? doc.line(target).from : null;
  const current = view.state.field(errorLines);
  let already: number | null = null;
  current.between(block.from, block.to, (from) => {
    already = from;
  });
  if (already === at) return;
  view.dispatch({ effects: markError.of({ from: block.from, to: block.to, at }) });
}

/* ------------------------------------------------------------------ the pictures */

/** One block's picture: draws the latest text a moment after it stops changing, keeping the last good one meanwhile. */
class Preview {
  readonly frame = document.createElement("div");
  readonly note = document.createElement("div");
  #source = "";
  #shown: string | null = null;
  #timer = 0;
  #token = 0;
  readonly #stopTheme: () => void;

  constructor(
    readonly dom: HTMLElement,
    public view: EditorView,
    readonly hooks: DiagramHooks,
  ) {
    this.frame.className = "cm-diagram-frame";
    this.note.className = "cm-diagram-note";
    dom.append(this.frame, this.note);
    this.#stopTheme = onDiagramThemeChange(() => {
      this.#shown = null;
      this.draw();
    });
  }

  show(source: string) {
    if (source === this.#source) return;
    const first = this.#source === "";
    this.#source = source;
    clearTimeout(this.#timer);
    if (first) this.draw();
    else this.#timer = window.setTimeout(() => this.draw(), REDRAW_DELAY_MS);
  }

  draw() {
    const source = this.#source;
    const token = ++this.#token;
    if (!source.trim()) {
      this.frame.replaceChildren();
      this.note.replaceChildren(hint("Write a diagram above, such as flowchart LR then A --> B."));
      this.#shown = null;
      return;
    }
    renderDiagram(source).then(
      (svg) => {
        if (token !== this.#token || !this.dom.isConnected) return;
        if (this.#shown !== source) {
          this.frame.innerHTML = svg;
          addDiagramTools(this.frame, source, this.hooks, {
            editSource: this.view.state.readOnly ? undefined : (next) => this.replace(source, next),
          });
          this.#shown = source;
        }
        this.note.replaceChildren();
        this.dom.classList.remove("has-error");
        this.settle(null);
      },
      (e) => {
        if (token !== this.#token || !this.dom.isConnected) return;
        const error = describeError(e);
        this.dom.classList.add("has-error");
        this.note.replaceChildren(diagramErrorNote(error));
        if (this.#shown === null) this.frame.replaceChildren();
        this.settle(error.line);
      },
    );
  }

  /**
   * Puts `next` in place of the block's text, if it's still `expected` (the text the buttons were made for). Returns
   * whether it did.
   */
  replace(expected: string, next: string): boolean {
    const { view } = this;
    if (view.state.readOnly) return false;
    let end: number;
    try {
      end = view.posAtDOM(this.dom);
    } catch {
      return false;
    }
    const block = view.state.field(diagramBlocks).blocks.find((b) => b.to === end);
    if (!block || block.source !== expected) return false;
    const doc = view.state.doc;
    const closing = doc.lineAt(block.to).number;
    if (closing - block.line < 2) return false;
    const from = doc.line(block.line + 1).from;
    const to = doc.line(closing - 1).to;
    view.dispatch({ changes: { from, to, insert: next.replace(/\n$/, "") }, userEvent: "input" });
    return true;
  }

  /** After the picture or message changes: let the editor re-measure, and mark (or clear) the wrong line. */
  settle(line: number | null) {
    this.view.requestMeasure();
    let end: number;
    try {
      end = this.view.posAtDOM(this.dom);
    } catch {
      return;
    }
    reportError(this.view, end, line);
  }

  destroy() {
    clearTimeout(this.#timer);
    this.#token++;
    this.#stopTheme();
  }
}

function hint(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "cm-diagram-hint";
  p.textContent = text;
  return p;
}

const previews = new WeakMap<HTMLElement, Preview>();

class DiagramWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly hooks: DiagramHooks,
  ) {
    super();
  }

  override eq(other: DiagramWidget) {
    return other.source === this.source;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-diagram-preview";
    dom.contentEditable = "false";
    const preview = new Preview(dom, view, this.hooks);
    previews.set(dom, preview);
    preview.show(this.source);
    return dom;
  }

  /** The same DOM, so the picture stays while the new text is drawn. */
  override updateDOM(dom: HTMLElement, view: EditorView) {
    const preview = previews.get(dom);
    if (!preview) return false;
    preview.view = view;
    preview.show(this.source);
    return true;
  }

  override destroy(dom: HTMLElement) {
    previews.get(dom)?.destroy();
  }

  override get estimatedHeight() {
    return 220;
  }

  override ignoreEvent() {
    return true;
  }
}

/** The blocks and their pictures, kept up to date as the text changes. */
const diagramBlocks = StateField.define<{ blocks: DiagramBlock[]; hooks: DiagramHooks; decorations: DecorationSet }>({
  create: (state) => build(state, {}),
  update: (value, tr) => (tr.docChanged ? build(tr.state, value.hooks) : value),
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

function build(state: EditorState, hooks: DiagramHooks) {
  const blocks = findDiagramBlocks(state.doc);
  const decorations = RangeSet.of(
    blocks.map((b) =>
      Decoration.widget({ widget: new DiagramWidget(b.source, hooks), block: true, side: 1 }).range(b.to),
    ),
  );
  return { blocks, hooks, decorations };
}

/** Live diagram previews under ```mermaid blocks, with what the app can do with them. */
export function diagramPreviews(hooks: DiagramHooks = {}): Extension {
  return [diagramBlocks.init((state) => build(state, hooks)), errorLines];
}
