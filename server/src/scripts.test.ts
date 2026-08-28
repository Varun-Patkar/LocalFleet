import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

describe("production index", () => {
  test("does not import or register fakeDriver", () => {
    const index = readFileSync(`${repoRoot}server/src/index.ts`, "utf8");
    expect(index).not.toMatch(/fakeDriver/);
    expect(index).not.toContain("drivers/fake");
  });
});

describe("setup scripts", () => {
  test("setup.sh runs install, checks, build, image, and detached start", () => {
    const sh = readFileSync(`${repoRoot}scripts/setup.sh`, "utf8");
    for (const needle of ["command -v node", "command -v pnpm", "docker info", "pnpm install", "build:web", "docker build", "pnpm start:detached"]) {
      expect(sh).toContain(needle);
    }
    expect(sh).not.toContain("pnpm start\n");
  });

  test("setup.ps1 runs install, checks, build, image, and detached start", () => {
    const ps1 = readFileSync(`${repoRoot}scripts/setup.ps1`, "utf8");
    for (const needle of ["Get-Command node", "Get-Command pnpm", "docker info", "pnpm install", "build:web", "docker build", "pnpm start:detached", "LOCALFLEET_NONINTERACTIVE", "Read-Host"]) {
      expect(ps1).toContain(needle);
    }
    expect(ps1).not.toContain("pnpm start\r\n");
  });
});
