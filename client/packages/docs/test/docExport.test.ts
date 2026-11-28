/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  crc32,
  docMarkdownFile,
  type ExportContext,
  exportFileName,
  mermaidBlocks,
  portableMarkdown,
  zip,
} from "../src/docExport";

const PERSON = "0b0a2c49-7f15-4a8e-9c1e-2d6a1b3c4d5e";
const COMMENT = "1c1b2c49-7f15-4a8e-9c1e-2d6a1b3c4d5e";

const context: ExportContext = {
  doc: (link) =>
    link.target?.toLowerCase() === "roadmap" ? { title: "Roadmap", url: "https://ink.example/orgs/o/docs/r" } : null,
  comment: (id) => ({ label: "Typo in the heading", url: `https://ink.example/comments/${id}` }),
  task: (key) =>
    key === "WEB-12" ? { title: "Fix the banner", url: "https://ink.example/orgs/o/docs/k?task=WEB-12" } : null,
  person: (id) => (id === PERSON ? "Rosie" : undefined),
};

describe("exporting docs", () => {
  it("makes Inklayer's own syntax portable", () => {
    const text = `See [[Roadmap]], [[roadmap#Q1|the plan]], [[Missing doc]] and [[comment:${COMMENT}]].
Tracked in [[task:WEB-12]] and [[task:OPS-1]]. Thanks <@${PERSON}>!`;
    expect(portableMarkdown(text, context)).toBe(
      `See [Roadmap](https://ink.example/orgs/o/docs/r), [the plan](https://ink.example/orgs/o/docs/r), Missing doc and [Typo in the heading](https://ink.example/comments/${COMMENT}).
Tracked in [WEB-12: Fix the banner](https://ink.example/orgs/o/docs/k?task=WEB-12) and OPS-1. Thanks @Rosie!`,
    );
  });

  it("leaves code alone, and keeps diagrams as mermaid", () => {
    const text = "Use `[[Roadmap]]` to link.\n\n```mermaid\nflowchart LR\n  A[[Roadmap]] --> B\n```\n";
    expect(portableMarkdown(text, context)).toBe(text);
  });

  it("writes a Markdown file with the title as its heading", () => {
    expect(docMarkdownFile("Launch plan", "\n\nSee [[Roadmap]]", context)).toBe(
      "# Launch plan\n\nSee [Roadmap](https://ink.example/orgs/o/docs/r)\n",
    );
    expect(exportFileName('Q1: "plan" / v2?', "md")).toBe("Q1 plan v2.md");
    expect(exportFileName("###", "pdf")).toBe("Doc.pdf");
  });

  it("finds the mermaid blocks to turn into pictures", () => {
    const md =
      "# T\n\n```mermaid\ngraph TD\nA-->B\n```\n\n````md\n```mermaid\nx\n```\n````\n~~~mermaid\nsequenceDiagram\n~~~";
    expect(mermaidBlocks(md)).toEqual([
      { first: 2, last: 5, source: "graph TD\nA-->B\n" },
      { first: 12, last: 14, source: "sequenceDiagram\n" },
    ]);
  });

  it("writes .zip files other tools can open", async () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const files = [
      { name: "Plan.md", data: new TextEncoder().encode("# Plan\n\n![Diagram 1](diagrams/diagram-1.png)\n") },
      { name: "diagrams/diagram-1.png", data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) },
      { name: "Café ✓.md", data: new Uint8Array() },
    ];
    const blob = zip(files);
    const dir = mkdtempSync(join(tmpdir(), "inklayer-zip-"));
    const path = join(dir, "export.zip");
    writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
    let tested: string;
    try {
      tested = execFileSync("unzip", ["-t", path], { encoding: "utf8" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // no unzip on this machine
      throw e;
    }
    expect(tested).toContain("No errors detected");
    execFileSync("unzip", ["-q", path, "-d", dir]);
    expect(readFileSync(join(dir, "Plan.md"), "utf8")).toContain("![Diagram 1]");
    expect([...readFileSync(join(dir, "diagrams/diagram-1.png"))]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(readFileSync(join(dir, "Café ✓.md")).length).toBe(0);
  });
});
