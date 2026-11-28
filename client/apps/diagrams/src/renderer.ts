import { type Browser, chromium, type Page } from "playwright-core";
import type { DiagramsApi, Format, Problem, Theme } from "./page/main";

/**
 * Headless Chromium with the diagrams page open, started on the first request and closed after a few idle minutes, so
 * the service costs little memory when nobody's writing diagrams. One request at a time: the page and mermaid are shared.
 */
export interface RendererOptions {
  /** Where the service serves the page, e.g. http://127.0.0.1:3000. The browser may load nothing else. */
  origin: string;
  /** Chromium to run (CHROMIUM_PATH); Playwright's own download when unset. */
  executablePath?: string;
  idleMs?: number;
  /** The longest one request may take. */
  timeoutMs?: number;
}

/** A diagram that can't be drawn (or has nothing to animate), with what's wrong. */
export class DiagramProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem.message);
  }
}

export class Renderer {
  #browser: Browser | null = null;
  #page: Page | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #idle: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly options: RendererOptions) {}

  check(sources: string[], theme: Theme): Promise<(Problem | null)[]> {
    return this.#run((page) =>
      page.evaluate(([s, t]) => (window as unknown as { inklayerDiagrams: DiagramsApi }).inklayerDiagrams.check(s, t), [
        sources,
        theme,
      ] as const),
    );
  }

  async render(source: string, format: Format, theme: Theme): Promise<{ bytes: Buffer; contentType: string }> {
    try {
      const result = await this.#run((page) =>
        page.evaluate(
          ([s, f, t]) => (window as unknown as { inklayerDiagrams: DiagramsApi }).inklayerDiagrams.render(s, f, t),
          [source, format, theme] as const,
        ),
      );
      return {
        bytes: result.base64 ? Buffer.from(result.data, "base64") : Buffer.from(result.data, "utf8"),
        contentType: result.contentType,
      };
    } catch (e) {
      // The page throws what's wrong as JSON; anything else is the service's own trouble.
      const json = /\{"line".*\}/s.exec(e instanceof Error ? e.message : "")?.[0];
      if (json) throw new DiagramProblem(JSON.parse(json) as Problem);
      throw e;
    }
  }

  async close(): Promise<void> {
    clearTimeout(this.#idle);
    const browser = this.#browser;
    this.#browser = null;
    this.#page = null;
    await browser?.close().catch(() => undefined);
  }

  #run<T>(work: (page: Page) => Promise<T>): Promise<T> {
    const next = this.#queue.then(async () => {
      clearTimeout(this.#idle);
      try {
        const page = await this.#open();
        return await withTimeout(work(page), this.options.timeoutMs ?? 30_000);
      } catch (e) {
        // A crashed or stuck browser is started afresh next time.
        if (!(e instanceof Error && /\{"line"/.test(e.message))) await this.close();
        throw e;
      } finally {
        this.#idle = setTimeout(() => void this.close(), this.options.idleMs ?? 180_000);
      }
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #open(): Promise<Page> {
    if (this.#page && !this.#page.isClosed()) return this.#page;
    await this.close();
    const browser = await chromium.launch({
      headless: true,
      ...(this.options.executablePath ? { executablePath: this.options.executablePath } : {}),
      // In a container: no /dev/shm to speak of, and no user namespaces for Chromium's own sandbox. The page loads
      // nothing but the service's own page (see the route below) and mermaid runs in its strict mode.
      chromiumSandbox: false,
      // Small servers: one renderer process, no site isolation (there's one page, from one origin), no GPU or
      // extras, and a cap on the page's JavaScript heap.
      args: [
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--no-first-run",
        "--no-zygote",
        "--renderer-process-limit=1",
        "--disable-site-isolation-trials",
        "--disable-features=site-per-process,Translate,MediaRouter,OptimizationHints,BackForwardCache",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-component-update",
        "--js-flags=--max-old-space-size=192",
      ],
    });
    this.#browser = browser;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled: true });
    // Nothing leaves: the page and its scripts, styles and fonts come from the service; any other request is refused.
    await context.route("**/*", (route) =>
      route.request().url().startsWith(`${this.options.origin}/`) ||
      route.request().url().startsWith("data:") ||
      route.request().url().startsWith("blob:")
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(`${this.options.origin}/page/index.html`);
    await page.waitForFunction(() => "inklayerDiagrams" in window, null, { timeout: 15_000 });
    this.#page = page;
    return page;
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`took longer than ${ms / 1000} seconds`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
