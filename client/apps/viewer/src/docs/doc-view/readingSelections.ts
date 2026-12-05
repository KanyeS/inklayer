import * as Y from "yjs";
import type { AwarenessUser, DocSession } from "../collab";
import { rangeInReading } from "./readingPositions";

type Cursor = { anchor: unknown; head: unknown };

/** The CSS Custom Highlight API, where the browser has it. */
type Highlights = Map<string, unknown>;
declare const Highlight: { new (...ranges: Range[]): unknown } | undefined;

function highlights(): Highlights | null {
  const registry = (globalThis.CSS as unknown as { highlights?: Highlights } | undefined)?.highlights;
  return registry && typeof Highlight === "function" ? registry : null;
}

/** A colour safe to put in a style sheet. */
const COLOUR = /^#[0-9a-f]{3,8}$/i;

/** Where someone's selection is in the text, or null when they have none (or only a caret). */
function selectionOf(session: DocSession, cursor: Cursor | null | undefined): [number, number] | null {
  if (!cursor?.anchor || !cursor.head) return null;
  const at = (rel: unknown) =>
    Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(rel), session.doc)?.index;
  const anchor = at(cursor.anchor);
  const head = at(cursor.head);
  return anchor === undefined || head === undefined || anchor === head ? null : [anchor, head];
}

/** Someone's light colour, for their selection, if it's safe to put in a style sheet. */
function highlightColour(user: AwarenessUser): string | null {
  if (COLOUR.test(user.colorLight ?? "")) return user.colorLight;
  return COLOUR.test(user.color) ? `${user.color}33` : null;
}

/**
 * Others' selections, highlighted in their colours over the reading view without changing it (as the editor shows
 * them while editing). Does nothing in browsers without highlights.
 */
export function paintReadingSelections(session: DocSession, root: HTMLElement) {
  const registry = highlights();
  const style = root.ownerDocument.createElement("style");
  root.ownerDocument.head.append(style);
  let names: string[] = [];

  const clear = () => {
    for (const name of names) registry?.delete(name);
    names = [];
  };

  const repaint = () => {
    if (!registry || typeof Highlight !== "function") return;
    clear();
    const text = session.text.toString();
    const rules: string[] = [];
    for (const [clientId, state] of session.awareness.getStates()) {
      if (clientId === session.doc.clientID) continue;
      const user = state.user as AwarenessUser | undefined;
      const selected = selectionOf(session, state.cursor as Cursor | null | undefined);
      const range = user && selected && rangeInReading(root, text, selected[0], selected[1]);
      if (!user || !range) continue;
      const name = `pm-peer-${clientId}`;
      registry.set(name, new Highlight(range));
      names.push(name);
      const colour = highlightColour(user);
      if (colour) rules.push(`::highlight(${name}) { background-color: ${colour}; }`);
    }
    style.textContent = rules.join("\n");
  };

  return {
    repaint,
    clear: () => {
      clear();
      style.remove();
    },
  };
}
