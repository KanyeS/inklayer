/** @jsxImportSource preact */
import type { ComponentChild } from "preact";
import type { LiveInit, LiveProject } from "../lib/live";
import { call } from "./call";

/**
 * The product new comments start in: the one whose features' page addresses match this page, else the one they last
 * went to, else the first; among the products this site shows if there are any (so new comments stay in view), else all
 * the products the person can comment in. Null when they can comment nowhere.
 */
export function startingProduct(init: LiveInit, shows: (projectId: string) => boolean): LiveProject | null {
  const commentable = init.projects.filter((p) => p.canComment);
  const pick = (list: LiveProject[]) =>
    list.find((p) => p.id === init.match?.projectId) ?? list.find((p) => p.id === init.lastProjectId) ?? list[0];
  return pick(commentable.filter((p) => shows(p.id))) ?? pick(commentable) ?? null;
}

/** A product's feature, as the comment box offers it. */
export interface FeatureChoice {
  id: string;
  name: string;
}

/**
 * Which feature of its product a new comment is about. By default the server picks it from the page's address (the
 * feature whose URL patterns match best); in the comment box the person can pick one instead. Features are loaded once
 * per product, when a comment is first written there.
 */
export class FeaturePick {
  readonly #features = new Map<string, FeatureChoice[] | "loading">();
  /** The feature picked for draft number n; none picked means "from the address". */
  #picked: { draft: number; featureId: string } | null = null;
  readonly #render: () => void;

  constructor(render: () => void) {
    this.#render = render;
  }

  /** What to add to the create request for draft `draft` in `projectId`: the picked feature, or nothing (the server picks). */
  request(draft: number, projectId: string): { featureId?: string } {
    const picked = this.#picked;
    const known = this.#loaded(projectId);
    return picked?.draft === draft && known.some((f) => f.id === picked.featureId)
      ? { featureId: picked.featureId }
      : {};
  }

  /** The "About" menu for draft `draft` in `projectId`, or nothing while the product has no features. */
  view(draft: number, projectId: string): ComponentChild {
    const features = this.#loaded(projectId);
    if (features.length === 0) return null;
    const value = this.#picked?.draft === draft ? this.#picked.featureId : "";
    return (
      <label className="target" title="The part of the product this comment is about">
        About
        <select
          value={value}
          onChange={(e) => {
            const id = (e.currentTarget as HTMLSelectElement).value;
            this.#picked = id ? { draft, featureId: id } : null;
            this.#render();
          }}
        >
          <option value="">From the page's address</option>
          {features.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
    );
  }

  /** The product's features if they're loaded; starts loading them (and redraws once they are) if not. */
  #loaded(projectId: string): FeatureChoice[] {
    const known = this.#features.get(projectId);
    if (Array.isArray(known)) return known;
    if (!known) {
      this.#features.set(projectId, "loading");
      void call<FeatureChoice[]>({ type: "live.features", projectId })
        .catch(() => [])
        .then((list) => {
          this.#features.set(projectId, list);
          if (list.length > 0) this.#render();
        });
    }
    return [];
  }
}
