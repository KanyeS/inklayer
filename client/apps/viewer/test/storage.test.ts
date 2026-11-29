import type { StorageItemResponse } from "@inklayer/api";
import { describe, expect, it } from "vitest";
import { formatBytes } from "../src/lib/format";
import { itemLink } from "../src/lib/storage";

describe("sizes for people", () => {
  it("counts in 1024s with one decimal under ten", () => {
    expect(formatBytes(812)).toBe("812 bytes");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(3.4 * 1024 ** 2)).toBe("3.4 MB");
    expect(formatBytes(12 * 1024 ** 3)).toBe("12 GB");
  });
});

const item = (over: Partial<StorageItemResponse>): StorageItemResponse => ({
  id: "file:1",
  category: "videos",
  title: "t",
  detail: null,
  size: 1,
  at: "2026-11-29T00:00:00Z",
  organizationId: "org",
  organizationName: null,
  by: null,
  annotationId: null,
  docId: null,
  docKind: null,
  projectId: null,
  ...over,
});

describe("where a storage item links to", () => {
  it("opens the comment, the board, or the doc trash", () => {
    expect(itemLink(item({ annotationId: "c1" }))).toBe("/comments/c1");
    expect(itemLink(item({ category: "board-images", docId: "b1" }))).toBe("/orgs/org/docs/b1");
    expect(itemLink(item({ category: "trash", docId: "d1" }))).toBe("/orgs/org/docs/deleted");
  });

  it("has nowhere to go for unattached files and deleted comments", () => {
    expect(itemLink(item({ category: "unattached", organizationId: null }))).toBeNull();
    expect(itemLink(item({ category: "trash", annotationId: "c1" }))).toBeNull();
  });
});
