// @vitest-environment node
// No page, as in the server's engine (Node does have its own timers and structuredClone).
import { describe, expect, it } from "vitest";
import { checkDiagrams } from "../src/check";

describe("checking diagrams without a page", () => {
  it("passes diagrams that can be drawn, of several kinds", async () => {
    const results = await checkDiagrams([
      "flowchart LR\n  A[Start] --> B{Ok?}\n  B -->|yes| C",
      "sequenceDiagram\n  Alice->>Bob: hi",
      'pie title Pets\n  "Dogs": 3',
      "classDiagram\n  class A\n  A <|-- B",
      "erDiagram\n  A ||--o{ B : has",
      "stateDiagram-v2\n  [*] --> S1\n  S1 --> [*]",
      "gantt\n  title T\n  section S\n  Task :a1, 2024-01-01, 3d",
      "architecture-beta\n  service db(database)[DB]",
    ]);
    expect(results).toEqual(Array(8).fill(null));
  });

  it("says what's wrong and on which line, kept inside the diagram", async () => {
    const [open, arrow, pie, kind] = await checkDiagrams([
      "flowchart LR\n  A[Start --> B",
      "sequenceDiagram\n  Alice->>: hi",
      'pie title Pets\n  "Dogs" 3',
      "nonsense here",
    ]);
    // Left open: mermaid points past the end, so it's the last line.
    expect(open).toMatchObject({ line: 2 });
    expect(arrow).toMatchObject({ line: 2 });
    expect(arrow?.message).toMatch(/didn't expect/);
    expect(pie).toMatchObject({ line: 2 });
    expect(kind).toMatchObject({ line: 1, message: expect.stringMatching(/kind of diagram/) });
  });
});
