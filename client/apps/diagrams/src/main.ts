import { fileURLToPath } from "node:url";
import { Renderer } from "./renderer";
import { createDiagramsServer } from "./server";

/**
 * The diagrams service. Settings (environment):
 *  - PORT (3000): where it listens.
 *  - DIAGRAMS_TOKEN: if set, requests need `Authorization: Bearer <token>` (the server sends Inklayer__Diagrams__Token).
 *  - CHROMIUM_PATH: a Chromium to run instead of Playwright's own headless shell (the image installs that one).
 *  - DIAGRAMS_IDLE_SECONDS (180): how long the browser stays open after the last request.
 */
const port = Number(process.env.PORT ?? 3000);
const renderer = new Renderer({
  origin: `http://127.0.0.1:${port}`,
  executablePath: process.env.CHROMIUM_PATH || undefined,
  idleMs: Number(process.env.DIAGRAMS_IDLE_SECONDS ?? 180) * 1000,
});
const server = createDiagramsServer({
  renderer,
  pageDir: fileURLToPath(new URL("./page/", import.meta.url)),
  token: process.env.DIAGRAMS_TOKEN || undefined,
});
server.listen(port, () => process.stdout.write(`diagrams: listening on :${port}\n`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close();
    void renderer.close().finally(() => process.exit(0));
  });
}
