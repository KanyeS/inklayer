/**
 * Checks mermaid diagrams without drawing them: mermaid's own parser, with the docs package's readable errors, so the
 * server can tell AI assistants which diagrams in a doc can't be drawn and on which line. It runs inside the server, in
 * its embedded V8 engine (ClearScript), where there's no page: mistakes only drawing would find (rare) aren't caught.
 *
 * The server calls globalThis.inklayerCheckDiagrams(json) with a JSON list of diagrams' text, and gets back (as a promise)
 * a JSON list with, for each, null when it can be drawn or { line, message, detail }.
 */

import "./host";
import { diagramProblem } from "@inklayer/docs/diagrams";
import mermaid from "mermaid";

/** Why a diagram can't be drawn. `line` is in the diagram's text, from 1, when mermaid says. */
export interface Problem {
  line: number | null;
  message: string;
  detail: string;
}

mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true });

/** For each diagram, null when it can be drawn, else what's wrong. */
export async function checkDiagrams(sources: string[]): Promise<(Problem | null)[]> {
  const results: (Problem | null)[] = [];
  for (const source of sources) {
    try {
      await mermaid.parse(source);
      results.push(null);
    } catch (e) {
      const problem = diagramProblem(source, e);
      results.push({ line: problem.line, message: problem.message, detail: problem.detail });
    }
  }
  return results;
}

(globalThis as Record<string, unknown>).inklayerCheckDiagrams = async (json: string): Promise<string> => {
  const sources: unknown = JSON.parse(json);
  if (!Array.isArray(sources) || sources.some((s) => typeof s !== "string")) {
    throw new Error("expected a JSON list of diagrams' text");
  }
  return JSON.stringify(await checkDiagrams(sources as string[]));
};
