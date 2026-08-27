import { build } from "esbuild";

// Electron's main process runs Node, which cannot load .ts directly. Bundle the
// TypeScript supervisor (main + local imports) into one ESM JS file Electron loads.
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["electron"],
});
