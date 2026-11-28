import { describe, expect, it } from "vitest";
import { LIMITS, parseCheck, parseRender } from "../src/server";

describe("the diagrams service's requests", () => {
  it("takes diagrams to check, light by default", () => {
    expect(parseCheck({ diagrams: ["graph TD\nA-->B"] })).toEqual({ diagrams: ["graph TD\nA-->B"], theme: "light" });
    expect(parseCheck({ diagrams: [], theme: "dark" }).theme).toBe("dark");
  });

  it("refuses what isn't a list of diagrams, too many, or too long", () => {
    expect(() => parseCheck({ diagrams: "graph TD" })).toThrow(/list of strings/);
    expect(() => parseCheck({ diagrams: [1] })).toThrow(/list of strings/);
    expect(() => parseCheck({ diagrams: Array(LIMITS.diagrams + 1).fill("graph TD") })).toThrow(/at most/);
    expect(() => parseCheck({ diagrams: ["x".repeat(LIMITS.source + 1)] })).toThrow(/longer/);
    expect(() => parseCheck({ diagrams: [], theme: "blue" })).toThrow(/light or dark/);
  });

  it("takes a diagram to draw, as PNG by default", () => {
    expect(parseRender({ source: "graph TD" })).toEqual({ source: "graph TD", format: "png", theme: "light" });
    expect(parseRender({ source: "graph TD", format: "gif", theme: "dark" })).toEqual({
      source: "graph TD",
      format: "gif",
      theme: "dark",
    });
    expect(() => parseRender({ source: " " })).toThrow(/source/);
    expect(() => parseRender({ source: "graph TD", format: "bmp" })).toThrow(/png, gif or svg/);
  });
});
