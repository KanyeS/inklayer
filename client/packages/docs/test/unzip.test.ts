/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { zip } from "../src/docExport";
import { unzip } from "../src/unzip";

const text = (data: Uint8Array) => new TextDecoder().decode(data);

describe("reading .zip files", () => {
  it("reads what our own export writes", async () => {
    const blob = zip([
      { name: "Plan.md", data: new TextEncoder().encode("# Plan") },
      { name: "diagrams/diagram-1.png", data: new Uint8Array([1, 2, 3]) },
    ]);
    const entries = await unzip(blob);
    expect(entries.map((e) => e.path)).toEqual(["Plan.md", "diagrams/diagram-1.png"]);
    expect(text(entries[0]!.data)).toBe("# Plan");
    expect([...entries[1]!.data]).toEqual([1, 2, 3]);
  });

  it("reads compressed zips from other tools, with folders and non-English names", async () => {
    let made: Uint8Array;
    try {
      const dir = mkdtempSync(join(tmpdir(), "inklayer-unzip-"));
      mkdirSync(join(dir, "Notes", "Café"), { recursive: true });
      writeFileSync(join(dir, "Notes", "Café", "Menu ✓.md"), "Espresso ".repeat(200));
      writeFileSync(join(dir, "Notes", "Index.md"), "See [Menu](Café/Menu%20✓.md)");
      execFileSync("zip", ["-qr", "-9", "export.zip", "Notes"], { cwd: dir });
      made = new Uint8Array(readFileSync(join(dir, "export.zip")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // no zip tool on this machine
      throw e;
    }
    const entries = await unzip(made);
    const byPath = new Map(entries.map((e) => [e.path, text(e.data)]));
    expect([...byPath.keys()].sort()).toEqual(["Notes/Café/Menu ✓.md", "Notes/Index.md"]);
    expect(byPath.get("Notes/Café/Menu ✓.md")).toBe("Espresso ".repeat(200));
  });

  it("refuses what isn't a zip", async () => {
    await expect(unzip(new TextEncoder().encode("hello"))).rejects.toThrow(/isn't a .zip/);
  });
});
