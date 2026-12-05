import { useEffect } from "react";
import * as Y from "yjs";
import type { AwarenessUser, DocSession, Peer } from "../collab";

/**
 * On a demo server, a couple of sample people "reading" each doc with you: their faces in the header, their pointers
 * moving over the text, and their carets and selections in the editor, so a visitor on their own can see what live
 * editing with others looks like. They exist only in this browser: nothing about them is sent to the server (the
 * session only ever sends its own awareness state) and they never change the doc.
 */

interface Sample {
  id: string;
  name: string;
  color: string;
}

export const SAMPLE_PEOPLE: readonly Sample[] = [
  { id: "demo-riley", name: "Riley (sample)", color: "#ea580c" },
  { id: "demo-sam", name: "Sam (sample)", color: "#0891b2" },
];

/** How often the sample people move. */
const TICK_MS = 120;

interface Walker {
  peer: Peer;
  clientId: number;
  user: AwarenessUser;
  /** Where the pointer is now, and where it's going. */
  pos: number;
  target: number;
  /** The start of a selection (or the caret) once it gets there. */
  anchor: number;
  head: number;
  /** Ticks to stay put before moving on. */
  wait: number;
  dx: number;
  dy: number;
}

/** The word at (or just after) an index: its start and end. Whitespace and punctuation are skipped. */
export function wordAround(text: string, index: number): [number, number] {
  const at = Math.max(0, Math.min(index, text.length));
  const word = /[\p{L}\p{N}'’-]/u;
  let start = at;
  while (start < text.length && !word.test(text[start]!)) start++;
  let end = start;
  while (end < text.length && word.test(text[end]!)) end++;
  while (start > 0 && word.test(text[start - 1]!)) start--;
  return [start, end];
}

/** Somewhere to go next: usually nearby (reading on), sometimes anywhere (jumping to another part). */
export function nextTarget(from: number, length: number, random: () => number = Math.random): number {
  if (length === 0) return 0;
  const near = random() < 0.75;
  const to = near ? from + Math.round((random() - 0.3) * 240) : Math.floor(random() * length);
  return Math.max(0, Math.min(length, to));
}

/** A random client id that isn't this browser's. */
function clientIdOtherThan(own: number, taken: Set<number>): number {
  let id = own;
  while (id === own || taken.has(id)) id = Math.floor(Math.random() * 0xffffffff);
  return id;
}

/** Puts a sample person's state into the awareness (locally only), so the editor and pointer layer draw them. */
function publish(session: DocSession, w: Walker, added: boolean): void {
  const text = session.text;
  const length = text.length;
  const clamp = (n: number) => Math.max(0, Math.min(n, length));
  const { awareness } = session;
  awareness.states.set(w.clientId, {
    user: w.user,
    cursor: {
      anchor: Y.createRelativePositionFromTypeIndex(text, clamp(w.anchor)),
      head: Y.createRelativePositionFromTypeIndex(text, clamp(w.head)),
    },
    pointer: { pos: clamp(w.pos), dx: w.dx, dy: w.dy },
  });
  // Kept fresh, or the awareness would drop them as gone after 30 seconds.
  const clock = (awareness.meta.get(w.clientId)?.clock ?? 0) + 1;
  awareness.meta.set(w.clientId, { clock, lastUpdated: Date.now() });
  // "change" only: the session sends on "update", and only its own state.
  awareness.emit("change", [
    { added: added ? [w.clientId] : [], updated: added ? [] : [w.clientId], removed: [] },
    "demo",
  ]);
}

/**
 * One step: move the pointer towards its target; once there, put the caret (or select a word) and wait a bit.
 * Whether anything moved.
 */
function step(session: DocSession, w: Walker): boolean {
  const length = session.text.length;
  if (w.wait > 0) {
    w.wait--;
    return false;
  }
  if (w.pos !== w.target) {
    const distance = w.target - w.pos;
    w.pos += Math.sign(distance) * Math.max(1, Math.ceil(Math.abs(distance) / 6));
    return true;
  }
  if (Math.random() < 0.4) {
    [w.anchor, w.head] = wordAround(session.text.toString(), w.pos);
  } else {
    w.anchor = w.pos;
    w.head = w.pos;
  }
  w.wait = 12 + Math.floor(Math.random() * 30);
  w.target = nextTarget(w.pos, length);
  w.dx = 2 + Math.random() * 10;
  w.dy = 6 + Math.random() * 8;
  return true;
}

/** Sample people moving about a text doc while it's open, on a demo server. */
export function useDemoPeers(session: DocSession | null, enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !session || session.kind !== "doc") return;
    const taken = new Set<number>();
    const walkers: Walker[] = SAMPLE_PEOPLE.map((p, i) => {
      const clientId = clientIdOtherThan(session.doc.clientID, taken);
      taken.add(clientId);
      const start = Math.floor((session.text.length * (i + 1)) / (SAMPLE_PEOPLE.length + 1));
      return {
        peer: { id: p.id, userId: p.id, name: p.name, color: p.color },
        clientId,
        user: { name: p.name, color: p.color, colorLight: `${p.color}33`, peerId: p.id },
        pos: start,
        target: start,
        anchor: start,
        head: start,
        wait: 5 + i * 10,
        dx: 4,
        dy: 8,
      };
    });
    for (const w of walkers) publish(session, w, true);

    const timer = window.setInterval(() => {
      for (const w of walkers) {
        // Back in the header after the session reconnects (which starts its list of people afresh).
        if (!session.peers.has(w.peer.id)) session.peerJoined(w.peer);
        // Drawn again when they move, and now and then anyway so they never look gone.
        if (step(session, w) || Date.now() - (session.awareness.meta.get(w.clientId)?.lastUpdated ?? 0) > 10_000)
          publish(session, w, false);
      }
    }, TICK_MS);

    return () => {
      window.clearInterval(timer);
      for (const w of walkers) session.peerLeft(w.peer.id, w.clientId);
    };
  }, [session, enabled]);
}
