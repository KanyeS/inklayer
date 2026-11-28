/**
 * The page the diagrams service drives in headless Chromium. It draws with the docs package's own code (diagrams.ts and
 * diagramExport.ts), in the app's theme colours and font, so a check here says exactly what people would see, and
 * pictures look like the app's. The service calls window.inklayerDiagrams through Playwright.
 */

import "@fontsource-variable/outfit";
import "@inklayer/ui/tokens.css";
import "./page.css";
import { diagramGif, diagramPng } from "@inklayer/docs/diagramExport";
import { DiagramError, describeError, renderDiagram } from "@inklayer/docs/diagrams";

export type Theme = "light" | "dark";
export type Format = "png" | "gif" | "svg";

export interface Problem {
  /** The line in the diagram's text (from 1), if mermaid says. */
  line: number | null;
  message: string;
  detail: string;
}

export interface DiagramsApi {
  /** For each diagram, null if it draws, else what's wrong. */
  check(sources: string[], theme: Theme): Promise<(Problem | null)[]>;
  /** The picture: SVG text, or PNG/GIF bytes in base64. Throws a Problem (as JSON in the message) if it can't be drawn. */
  render(source: string, format: Format, theme: Theme): Promise<{ data: string; base64: boolean; contentType: string }>;
}

function setTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

const problem = (e: unknown): Problem => {
  const error = describeError(e);
  return { line: error.line, message: error.message, detail: error.detail };
};

async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

const api: DiagramsApi = {
  async check(sources, theme) {
    await document.fonts.ready;
    setTheme(theme);
    const results: (Problem | null)[] = [];
    for (const source of sources) {
      try {
        await renderDiagram(source);
        results.push(null);
      } catch (e) {
        results.push(problem(e));
      }
    }
    return results;
  },
  async render(source, format, theme) {
    await document.fonts.ready;
    setTheme(theme);
    try {
      if (format === "svg") {
        return { data: await renderDiagram(source, { exportable: true }), base64: false, contentType: "image/svg+xml" };
      }
      const blob = format === "gif" ? await diagramGif(source) : await diagramPng(source);
      return { data: await base64(blob), base64: true, contentType: blob.type };
    } catch (e) {
      // A diagram that can't be drawn, or (for a GIF) one with nothing to animate.
      const p: Problem =
        e instanceof DiagramError
          ? problem(e)
          : { line: null, message: String((e as Error)?.message ?? e), detail: "" };
      throw new Error(JSON.stringify(p));
    }
  },
};

(window as unknown as { inklayerDiagrams: DiagramsApi }).inklayerDiagrams = api;
