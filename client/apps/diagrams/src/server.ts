import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import type { Format, Theme } from "./page/main";
import { DiagramProblem, type Renderer } from "./renderer";

/**
 * The service's HTTP API, for the Inklayer server only (it isn't published outside the stack):
 *  - POST /check  { diagrams: string[], theme? }           → { results: (null | { line, message, detail })[] }
 *  - POST /render { source, format: png|gif|svg, theme? }   → the picture, or 422 { line, message, detail }
 *  - GET  /health                                           → ok
 *  - GET  /page/…  the page headless Chromium opens (from dist/page)
 * With DIAGRAMS_TOKEN set, the API wants `Authorization: Bearer <token>`.
 */

export const LIMITS = {
  /** Request bodies, in bytes. */
  body: 512 * 1024,
  /** One diagram's text, in characters. */
  source: 50_000,
  /** Diagrams checked in one request. */
  diagrams: 40,
};

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
};

class BadRequest extends Error {}

/** Checks a request's body: the diagrams to check, or the one to draw and how. Throws BadRequest. */
export function parseCheck(body: unknown): { diagrams: string[]; theme: Theme } {
  const b = body as { diagrams?: unknown; theme?: unknown } | null;
  if (!b || !Array.isArray(b.diagrams) || b.diagrams.some((d) => typeof d !== "string"))
    throw new BadRequest("diagrams must be a list of strings");
  if (b.diagrams.length > LIMITS.diagrams) throw new BadRequest(`at most ${LIMITS.diagrams} diagrams at a time`);
  if ((b.diagrams as string[]).some((d) => d.length > LIMITS.source))
    throw new BadRequest(`a diagram is longer than ${LIMITS.source} characters`);
  return { diagrams: b.diagrams as string[], theme: theme(b.theme) };
}

export function parseRender(body: unknown): { source: string; format: Format; theme: Theme } {
  const b = body as { source?: unknown; format?: unknown; theme?: unknown } | null;
  if (!b || typeof b.source !== "string" || !b.source.trim()) throw new BadRequest("source must be the diagram's text");
  if (b.source.length > LIMITS.source) throw new BadRequest(`the diagram is longer than ${LIMITS.source} characters`);
  const format = b.format ?? "png";
  if (format !== "png" && format !== "gif" && format !== "svg") throw new BadRequest("format must be png, gif or svg");
  return { source: b.source, format, theme: theme(b.theme) };
}

function theme(value: unknown): Theme {
  if (value === undefined || value === null || value === "light") return "light";
  if (value === "dark") return "dark";
  throw new BadRequest("theme must be light or dark");
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > LIMITS.body) throw new BadRequest("the request is too big");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("the body isn't JSON");
  }
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  res.writeHead(status, { "content-type": type, "content-length": data.length, "cache-control": "no-store" });
  res.end(data);
}

/** The page and its assets, for the browser. */
async function servePage(res: ServerResponse, pageDir: string, path: string) {
  const file = normalize(path.slice("/page/".length) || "index.html");
  if (file.startsWith("..") || file.includes("\0")) return send(res, 404, "not found", "text/plain");
  try {
    const data = await readFile(join(pageDir, file));
    return send(res, 200, data, TYPES[extname(file)] ?? "application/octet-stream");
  } catch {
    return send(res, 404, "not found", "text/plain");
  }
}

/** POST /check and /render. */
async function serveApi(req: IncomingMessage, res: ServerResponse, path: string, renderer: Renderer) {
  const body = await readJson(req);
  if (path === "/check") {
    const { diagrams, theme } = parseCheck(body);
    return send(res, 200, { results: diagrams.length ? await renderer.check(diagrams, theme) : [] });
  }
  const { source, format, theme } = parseRender(body);
  const picture = await renderer.render(source, format, theme);
  return send(res, 200, picture.bytes, picture.contentType);
}

export function createDiagramsServer({
  renderer,
  pageDir,
  token,
}: {
  renderer: Renderer;
  pageDir: string;
  token?: string;
}): Server {
  return createServer(async (req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && pathname === "/health") return send(res, 200, "ok", "text/plain");
      if (req.method === "GET" && pathname.startsWith("/page/")) return await servePage(res, pageDir, pathname);
      if (req.method !== "POST" || (pathname !== "/check" && pathname !== "/render"))
        return send(res, 404, { message: "not found" });
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { message: "unauthorized" });
      return await serveApi(req, res, pathname, renderer);
    } catch (e) {
      if (e instanceof BadRequest) return send(res, 400, { message: e.message });
      if (e instanceof DiagramProblem) return send(res, 422, e.problem);
      process.stderr.write(`diagrams: ${(e as Error)?.stack ?? e}\n`);
      return send(res, 503, { message: `the diagram service couldn't do that: ${(e as Error).message}` });
    }
  });
}
