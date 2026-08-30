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

// A separate sandbox-compatible CommonJS preload keeps the renderer isolated
// while exposing only the narrow routine-authority bridge.
await build({
  entryPoints: ["src/preload.ts"],
  outfile: "dist/preload.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
});
