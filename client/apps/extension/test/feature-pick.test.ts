import { describe, expect, it } from "vitest";
import type { LiveInit } from "../src/lib/live";
import { startingProduct } from "../src/live/feature-pick";
import { project } from "./live-fixtures";

const shop = project({ id: "shop", canComment: true });
const blog = project({ id: "blog", canComment: true });
const docs = project({ id: "docs", canComment: false });
const start = (overrides: Partial<LiveInit>, shows: (id: string) => boolean = () => true) =>
  startingProduct({ projects: [blog, shop, docs], lastProjectId: null, ...overrides } as LiveInit, shows)?.id ?? null;

describe("the product new comments start in", () => {
  it("is the one whose features match the page, then the last one used, then the first", () => {
    const match = { projectId: "shop", projectName: "Shop", featureId: "f", featureName: "Checkout" };
    expect(start({ match, lastProjectId: "blog" })).toBe("shop");
    expect(start({ lastProjectId: "shop" })).toBe("shop");
    expect(start({})).toBe("blog");
  });

  it("prefers the products the site shows, and only ones the person can comment in", () => {
    expect(start({ lastProjectId: "blog" }, (id) => id === "shop")).toBe("shop");
    expect(start({ lastProjectId: "docs" }, (id) => id === "docs")).toBe("blog");
    expect(startingProduct({ projects: [docs], lastProjectId: null } as unknown as LiveInit, () => true)).toBeNull();
  });
});
