// @vitest-environment jsdom
import { renderMarkdown } from "@pinmeld/docs/reading";
import { describe, expect, it } from "vitest";
import { domPointAt, rangeInReading, textPosAt } from "../src/docs/doc-view/readingPositions";

const TEXT = "# Welcome aboard\n\nSome words to read here.\n\n- first item\n- [ ] a task to do\n\nAfter the list.";

function reading(text = TEXT): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderMarkdown(text, { doc: () => null, sourceLines: true });
  document.body.replaceChildren(root);
  return root;
}

/** The shown text from a DOM point to the end of its node. */
const shownFrom = (at: { node: Text; offset: number } | null) => at?.node.data.slice(at.offset);

describe("text positions in the reading view", () => {
  it("finds a position's words in the rendered doc, past Markdown's marks", () => {
    const root = reading();
    expect(shownFrom(domPointAt(root, TEXT, TEXT.indexOf("Welcome")))).toBe("Welcome aboard");
    expect(shownFrom(domPointAt(root, TEXT, TEXT.indexOf("words")))).toBe("words to read here.");
    expect(shownFrom(domPointAt(root, TEXT, TEXT.indexOf("item")))).toBe("item");
    expect(shownFrom(domPointAt(root, TEXT, TEXT.indexOf("a task")))).toBe("a task to do");
    expect(shownFrom(domPointAt(root, TEXT, TEXT.indexOf("list.")))).toBe("list.");
  });

  it("maps a point in the rendered doc back to the text", () => {
    const root = reading();
    for (const word of ["aboard", "read", "item", "task", "After"]) {
      const at = domPointAt(root, TEXT, TEXT.indexOf(word));
      expect(at && textPosAt(root, TEXT, at.node, at.offset)).toBe(TEXT.indexOf(word));
    }
    expect(textPosAt(root, TEXT, document.body, 0)).toBeNull();
  });

  it("gives the range a selection covers, and none when it's empty", () => {
    const root = reading();
    const from = TEXT.indexOf("words");
    expect(rangeInReading(root, TEXT, from, from + "words to read".length)?.toString()).toBe("words to read");
    expect(rangeInReading(root, TEXT, from, from)).toBeNull();
  });
});
