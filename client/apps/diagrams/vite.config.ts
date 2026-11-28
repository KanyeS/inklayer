import { defineConfig } from "vite";

// Two builds into dist/ (deploy/diagrams.Dockerfile copies it):
//  - page: the page headless Chromium opens (dist/page/), which draws diagrams with the docs package's own code, in the
//    app's theme and font, so what the service says matches what people see.
//  - default: the HTTP service itself (dist/server.mjs), for Node. Playwright stays an ordinary dependency.
export default defineConfig(({ mode }) =>
  mode === "page"
    ? {
        root: "src/page",
        base: "/page/",
        build: { outDir: "../../dist/page", emptyOutDir: true, target: "chrome120" },
      }
    : {
        build: {
          outDir: "dist",
          emptyOutDir: false,
          target: "node22",
          ssr: "src/main.ts",
          rollupOptions: { output: { entryFileNames: "server.mjs" } },
        },
        ssr: { external: ["playwright-core"] },
      },
);
