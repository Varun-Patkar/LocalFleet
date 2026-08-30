import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function packageJson(path: string): { scripts: Record<string, string> } {
  return JSON.parse(readFileSync(path, "utf8")) as { scripts: Record<string, string> };
}

describe("supervisor build contract", () => {
  test("builds the renderer before Electron main and preload", () => {
    const scripts = packageJson(`${repoRoot}supervisor/package.json`).scripts;

    expect(scripts["build:web"]).toBe("pnpm --workspace-root build:web");
    expect(scripts["build:electron"]).toBe("node build.mjs");
    expect(scripts.build).toBe("pnpm run build:web && pnpm run build:electron");
    expect(scripts.start).toBe("pnpm run build && electron .");
  });

  test("root start delegates once to the supervisor start script", () => {
    const scripts = packageJson(`${repoRoot}package.json`).scripts;

    expect(scripts.start).toBe("pnpm --filter @localfleet/supervisor start");
  });
});