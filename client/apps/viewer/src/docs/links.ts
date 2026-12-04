import { relinkEdits, type WikiLink } from "@inklayer/docs/docMarkdown";
import { editDoc } from "./collab";
import { type DocSummary, type DocTree, docsApi } from "./docsApi";

/** The space a doc is in: its product's id, or null for General (and for docs not in the tree). */
export function spaceOf(tree: Pick<DocTree, "docs">, docId: string): string | null {
  return tree.docs.find((d) => d.id === docId)?.projectId ?? null;
}

/**
 * The docs a board's or kanban's summary may name, by id: General's and those in its own space (`space`). The summary is
 * its searchable text, which everyone who sees it reads, so other products' doc titles stay out of it.
 */
export function summaryDocs(tree: Pick<DocTree, "docs">, space: string | null): Map<string, DocSummary> {
  return new Map(tree.docs.filter((d) => !d.projectId || d.projectId === space).map((d) => [d.id, d]));
}

/**
 * Finds the doc a link means, with the server's rules: [[Folder/Title]] by path; [[Title]] by title, top level first.
 * Paths repeat across spaces, so a doc in `fromSpace` (the linking doc's product, or null for General) wins, then
 * General, then other products. Only docs the reader can see are in `docs`, so others never match.
 */
export function resolveLink(docs: DocSummary[], link: WikiLink, fromSpace: string | null = null): DocSummary | null {
  if (!link.target) return null;
  const key = link.target.toLowerCase();
  const near = (d: DocSummary) => ((d.projectId ?? null) === fromSpace ? 0 : d.projectId ? 2 : 1);
  if (key.includes("/")) {
    return docs.filter((d) => pathOf(d).toLowerCase() === key).sort((a, b) => near(a) - near(b))[0] ?? null;
  }
  const matches = docs.filter((d) => d.title.toLowerCase() === key);
  return (
    matches.sort(
      (a, b) =>
        near(a) - near(b) || Number(a.folder !== "") - Number(b.folder !== "") || pathOf(a).localeCompare(pathOf(b)),
    )[0] ?? null
  );
}

export const pathOf = (d: { folder: string; title: string }) => (d.folder ? `${d.folder}/${d.title}` : d.title);

/** Creates the doc a link names (in its folder, if it has one) in `space` (a product, or null for General) and returns it. */
export function createFromLink(orgId: string, target: string, space: string | null = null): Promise<DocSummary> {
  const slash = target.lastIndexOf("/");
  return docsApi.create(
    orgId,
    slash >= 0 ? target.slice(slash + 1) : target,
    slash >= 0 ? target.slice(0, slash) : "",
    "doc",
    space,
  );
}

/**
 * After docs were renamed or moved, rewrites the links in the docs the server listed, so they keep pointing at them.
 * `moves` maps each doc's old place to its new one. Links by path follow the new path; links by title follow a new title.
 */
export async function rewriteLinks(
  relinkDocs: string[],
  moves: { from: { folder: string; title: string }; to: { folder: string; title: string } }[],
): Promise<void> {
  const byPath = new Map(moves.map((m) => [pathOf(m.from).toLowerCase(), m.to]));
  const byTitle = new Map(
    moves.filter((m) => m.from.title !== m.to.title).map((m) => [m.from.title.toLowerCase(), m.to]),
  );
  const targetFor = (link: WikiLink) => {
    const key = link.target!.toLowerCase();
    const to = key.includes("/") ? byPath.get(key) : byTitle.get(key);
    return key.includes("/") ? pathOf(to!) : to!.title;
  };
  const matches = (key: string) => (key.includes("/") ? byPath.has(key) : byTitle.has(key));

  for (const docId of relinkDocs) {
    await editDoc(docId, (text) => {
      for (const edit of relinkEdits(text.toString(), matches, targetFor)) {
        text.delete(edit.from, edit.to - edit.from);
        text.insert(edit.from, edit.insert);
      }
    }).catch(() => undefined);
  }
}
