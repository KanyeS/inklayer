import { describe, expect, it } from "vitest";
import { withAccent } from "../src/live/accent-css";

describe("the panel's accent colour", () => {
  it("leaves the panel's styles alone with no accent, or a malformed one", () => {
    expect(withAccent("x{}", null)).toBe("x{}");
    expect(withAccent("x{}", "purple")).toBe("x{}");
  });

  it("sets the accent in the shadow root, with readable text and a lighter tint for links in the dark", () => {
    const css = withAccent("x{}", "#facc15");
    expect(css.startsWith("x{}\n")).toBe(true);
    expect(css).toContain(":host, :host(.dark) { --primary: #facc15; --primary-foreground: #111111;");
    expect(css).toContain("color-mix(in oklch, var(--primary) 55%, white)");
  });
});
