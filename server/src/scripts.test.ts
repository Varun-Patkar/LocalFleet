import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

test("setup.sh runs install, build, image, start", () => {
  const sh = readFileSync(`${repoRoot}scripts/setup.sh`, "utf8");
  for (const needle of ["pnpm install", "build:web", "docker build", "pnpm start"])
    expect(sh).toContain(needle);
});
