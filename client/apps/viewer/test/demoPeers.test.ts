import { describe, expect, it } from "vitest";
import { nextTarget, wordAround } from "../src/docs/doc-view/demoPeers";

describe("sample people in demo docs", () => {
  it("select the word at a position, skipping spaces and punctuation to the next one", () => {
    const text = "Hello, live docs!";
    expect(wordAround(text, 2)).toEqual([0, 5]);
    expect(wordAround(text, 5)).toEqual([7, 11]);
    expect(wordAround(text, 16)).toEqual([17, 17]);
  });

  it("go somewhere within the doc", () => {
    for (const r of [0, 0.2, 0.5, 0.74, 0.76, 0.99]) {
      const to = nextTarget(50, 100, () => r);
      expect(to).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(100);
    }
    expect(nextTarget(0, 0)).toBe(0);
  });
});
