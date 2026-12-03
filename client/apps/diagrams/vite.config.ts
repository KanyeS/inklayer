import { defineConfig } from "vite";

// One self-contained script (no imports, no modules) for the server's embedded V8 engine, written next to the server's
// code like the viewer's wwwroot (git-ignored; deploy/Dockerfile builds it). It defines
// globalThis.inklayerCheckDiagrams: see src/check.ts and server/.../Features/Diagrams/DiagramService.cs.
export default defineConfig({
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "../../../server/src/Inklayer.Api/DiagramCheck",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
    lib: {
      entry: "src/check.ts",
      formats: ["iife"],
      name: "inklayerDiagramCheck",
      fileName: () => "diagram-check.js",
    },
  },
});
