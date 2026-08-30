import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const target = "http://127.0.0.1:8799";
const webRoot = fileURLToPath(new URL(".", import.meta.url));

function rendererSourceHash(): string {
  const files = [resolve(webRoot, "index.html")];
  const pending = [resolve(webRoot, "src")];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }

  const hash = createHash("sha256");
  for (const path of files.sort()) {
    hash.update(relative(webRoot, path).replaceAll("\\", "/"));
    hash.update("\0");
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return hash.digest("hex");
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: "localfleet-build-manifest",
      generateBundle(_options, bundle) {
        const entry = Object.values(bundle).find(
          (output) => output.type === "chunk" && output.isEntry,
        );
        if (!entry) throw new Error("LocalFleet renderer entry was not emitted");

        this.emitFile({
          type: "asset",
          fileName: "localfleet-build.json",
          source: `${JSON.stringify({
            schemaVersion: 1,
            sourceHash: rendererSourceHash(),
            entry: entry.fileName,
            routineAuthority: "desktop-bridge",
            sessionBootstrap: false,
            directRoutineMutation: false,
          }, null, 2)}\n`,
        });
      },
    },
  ],
  build: {
    outDir: "../supervisor/web-dist",
    emptyOutDir: true,
  },
  server: {
    port: 5199,
    proxy: {
      "/bots": target,
      "/config": target,
      "/engines": target,
      "/threads": target,
      "/events": target,
      "/health": target,
    },
  },
});
