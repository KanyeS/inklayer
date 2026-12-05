/**
 * Text positions in the reading view. The rendered doc's blocks carry the lines of the text they came from
 * (renderMarkdown's sourceLines), so a position in the text maps to a block, and within it to the same share of its
 * words; and back again. Close rather than exact (Markdown's marks aren't shown), which is enough to put someone's
 * pointer or selection on the words they're at.
 */

/** Where each line of the text starts. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** The line a position is on. */
function lineOf(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

interface Block {
  el: HTMLElement;
  start: number;
  end: number;
}

function blockOf(el: HTMLElement): Block {
  const start = Number(el.dataset.srcLine);
  return { el, start, end: Math.max(start + 1, Number(el.dataset.srcEnd)) };
}

/** The innermost block holding a line, or the nearest block before it (for blank lines between blocks). */
function blockAt(root: HTMLElement, line: number): Block | null {
  let holding: Block | null = null;
  let before: Block | null = null;
  for (const el of root.querySelectorAll<HTMLElement>("[data-src-line]")) {
    const block = blockOf(el);
    if (block.start > line) break;
    // In document order, so a later block holding the line is inside an earlier one.
    if (line < block.end) holding = block;
    before = block;
  }
  return holding ?? before;
}

/** Markdown's marks at the start of a block's first line: indents, quotes, headings, list bullets and checkboxes. */
const LEADING_MARKS = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\])?)?/;

/** The part of the text a block shows: from after its leading marks to the end of its last words. */
function sourceSpan(text: string, starts: number[], block: Block): [number, number] {
  const from = starts[block.start] ?? text.length;
  let to = Math.max(from, (starts[block.end] ?? text.length + 1) - 1);
  // Blank lines a block's range takes in (a list item's, before the next block) show nothing.
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  const marks = LEADING_MARKS.exec(text.slice(from, to))?.[0].length ?? 0;
  return [from + marks, to];
}

/** The text nodes a block shows, in order. */
function textNodes(el: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  return nodes;
}

/** Where in the reading view a position in the text is: a text node and an offset in it. */
export function domPointAt(root: HTMLElement, text: string, pos: number): { node: Text; offset: number } | null {
  const starts = lineStarts(text);
  const block = blockAt(root, lineOf(starts, Math.max(0, Math.min(pos, text.length))));
  if (!block) return null;
  const [from, to] = sourceSpan(text, starts, block);
  const nodes = textNodes(block.el);
  const shown = nodes.reduce((n, t) => n + t.data.length, 0);
  if (nodes.length === 0) return null;
  const share = to > from ? Math.max(0, Math.min(1, (pos - from) / (to - from))) : 0;
  let left = Math.round(share * shown);
  for (const node of nodes) {
    if (left <= node.data.length) return { node, offset: left };
    left -= node.data.length;
  }
  const last = nodes[nodes.length - 1]!;
  return { node: last, offset: last.data.length };
}

/** The position in the text that a point in the reading view (a node and an offset in it) shows. */
export function textPosAt(root: HTMLElement, text: string, node: Node, offset: number): number | null {
  const el = (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest<HTMLElement>(
    "[data-src-line]",
  );
  if (!el || !root.contains(el)) return null;
  const block = blockOf(el);
  const [from, to] = sourceSpan(text, lineStarts(text), block);
  const nodes = textNodes(el);
  const shown = nodes.reduce((n, t) => n + t.data.length, 0);
  let before = 0;
  for (const t of nodes) {
    if (t === node) {
      before += offset;
      break;
    }
    if (node.contains(t)) break;
    before += t.data.length;
  }
  const share = shown > 0 ? Math.min(1, before / shown) : 0;
  return Math.round(from + share * (to - from));
}

/** On screen (viewport coordinates), where a position in the text is shown. */
export function coordsInReading(root: HTMLElement, text: string, pos: number): { left: number; top: number } | null {
  const at = domPointAt(root, text, pos);
  if (!at) return null;
  const range = root.ownerDocument.createRange();
  // A character wide: a collapsed range has no box in some browsers.
  const end = Math.min(at.offset + 1, at.node.data.length);
  const start = end > at.offset ? at.offset : Math.max(0, at.offset - 1);
  range.setStart(at.node, start);
  range.setEnd(at.node, end);
  const rect = range.getClientRects()[0] ?? at.node.parentElement?.getBoundingClientRect();
  if (!rect) return null;
  return { left: end > at.offset ? rect.left : rect.right, top: rect.top };
}

/** The range of the reading view that shows the text from one position to another. */
export function rangeInReading(root: HTMLElement, text: string, from: number, to: number): Range | null {
  const start = domPointAt(root, text, Math.min(from, to));
  const end = domPointAt(root, text, Math.max(from, to));
  if (!start || !end) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range.collapsed ? null : range;
}

/** The text position under a point on screen (viewport coordinates), if it's over the doc's text. */
export function textPosAtPoint(root: HTMLElement, text: string, x: number, y: number): number | null {
  const doc = root.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const caret = doc.caretPositionFromPoint?.(x, y);
  if (caret) return textPosAt(root, text, caret.offsetNode, caret.offset);
  const range = doc.caretRangeFromPoint?.(x, y);
  return range ? textPosAt(root, text, range.startContainer, range.startOffset) : null;
}
