import { describe, expect, it } from "vitest";
import {
  cleanTitle,
  type ImportContext,
  importableMarkdown,
  mentionedNames,
  planDocImport,
  resolvePath,
  splitTitle,
  stripNotionId,
} from "../src/docImport";

const DOC = "11111111-2222-3333-4444-555555555555";
const ORG = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const COMMENT = "99999999-8888-7777-6666-555555555555";
const PERSON = "0b0a2c49-7f15-4a8e-9c1e-2d6a1b3c4d5e";

const ctx: ImportContext = {
  origin: "https://ink.example",
  docById: (id) => (id === DOC ? "Plans/Roadmap" : null),
  file: (path) => ({ "Notes/Menu.md": "Imported/Menu", "Notes/Sub/Deep.md": "Imported/Sub/Deep" })[path] ?? null,
  image: (path) => (path === "Notes/img/logo.png" ? "data:image/png;base64,AAA" : null),
  person: (name) => (name === "Rosie" ? PERSON : null),
};

const enc = (s: string) => new TextEncoder().encode(s);

describe("importing Markdown", () => {
  it("turns this app's addresses back into links", () => {
    const text = `See [Roadmap](https://ink.example/orgs/${ORG}/docs/${DOC}), [the plan](/orgs/${ORG}/docs/${DOC}),
[Typo](https://ink.example/comments/${COMMENT}) and [WEB-12: Fix it](https://ink.example/orgs/${ORG}/docs/${DOC}?task=WEB-12).
[Gone](https://ink.example/orgs/${ORG}/docs/00000000-0000-0000-0000-000000000000) stays.`;
    expect(importableMarkdown(text, "Doc.md", ctx)).toBe(`See [[Plans/Roadmap]], [[Plans/Roadmap|the plan]],
[[comment:${COMMENT}|Typo]] and [[task:WEB-12]].
[Gone](https://ink.example/orgs/${ORG}/docs/00000000-0000-0000-0000-000000000000) stays.`);
  });

  it("links the imported files to each other, and puts their pictures in", () => {
    const text =
      "[Menu](Menu.md) · [deep part](Sub/Deep.md#Prices) · [web](https://x.example/a.md) · ![Logo](img/logo.png) · ![[logo.png]] · ![big](img/big.png)";
    expect(importableMarkdown(text, "Notes/Index.md", ctx)).toBe(
      "[[Imported/Menu]] · [[Imported/Sub/Deep#Prices|deep part]] · [web](https://x.example/a.md) · ![Logo](data:image/png;base64,AAA) · ![[logo.png]] · ![big](img/big.png)",
    );
  });

  it("makes @names mentions when the person is known, and leaves code and emails alone", () => {
    const text = "Thanks @Rosie and @Nobody! Mail rosie@example.com.\n\n```\n@Rosie [x](Menu.md)\n```";
    expect(importableMarkdown(text, "Notes/A.md", ctx)).toBe(
      `Thanks <@${PERSON}> and @Nobody! Mail rosie@example.com.\n\n\`\`\`\n@Rosie [x](Menu.md)\n\`\`\``,
    );
    expect(mentionedNames(text)).toEqual(["Rosie", "Nobody"]);
  });

  it("tidies names and paths", () => {
    expect(stripNotionId("Roadmap 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md")).toBe("Roadmap.md");
    expect(stripNotionId("Projects 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d")).toBe("Projects");
    expect(cleanTitle("Q1 [draft] #2 / v3")).toBe("Q1 draft 2 v3");
    expect(cleanTitle("###")).toBe("Untitled");
    expect(resolvePath("a/b/c.md", "../d.md")).toBe("a/d.md");
    expect(splitTitle("# Launch plan\n\nBody")).toEqual({ title: "Launch plan", body: "Body" });
    expect(splitTitle("Body only").title).toBeNull();
  });

  it("plans a zip as folders of docs with unique titles", () => {
    const files = [
      { path: "Export-123/Roadmap 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md", data: enc("# Roadmap\n\nQ1") },
      { path: "Export-123/Projects/Checkout.md", data: enc("﻿No title\r\nhere") },
      { path: "Export-123/Projects/Checkout.markdown", data: enc("# Something else\nx") },
      { path: "Export-123/img/logo.png", data: new Uint8Array([1]) },
      { path: "__MACOSX/Export-123/._Roadmap.md", data: enc("junk") },
      { path: "Export-123/.obsidian/workspace.md", data: enc("junk") },
    ];
    const plan = planDocImport(files, "Imported", (folder, title) => folder === "Imported" && title === "Roadmap");
    expect(plan.docs).toEqual([
      { path: files[0]!.path, folder: "Imported", title: "Roadmap 2", text: "Q1" },
      { path: files[1]!.path, folder: "Imported/Projects", title: "Checkout", text: "No title\nhere" },
      { path: files[2]!.path, folder: "Imported/Projects", title: "Checkout 2", text: "# Something else\nx" },
    ]);
    expect(plan.folders).toEqual(["Imported/Projects"]);
    expect([...plan.images.keys()]).toEqual(["Export-123/img/logo.png"]);
  });

  it("gives a file on its own the title it starts with", () => {
    const plan = planDocImport([{ path: "launch-plan.md", data: enc("# Launch plan\n\nShip it") }], "", () => false);
    expect(plan.docs[0]).toMatchObject({ folder: "", title: "Launch plan", text: "Ship it" });
  });
});
