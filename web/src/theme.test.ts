import { test, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Located by walking up from the runner cwd so the test does not depend on
// which package directory vitest was started from.
function themeCssPath(): string {
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    for (const rel of ["src/theme.css", "web/src/theme.css"]) {
      const candidate = resolve(dir, rel);
      if (existsSync(candidate)) return candidate;
    }
    dir = resolve(dir, "..");
  }
  throw new Error("theme.css not found");
}

const css = readFileSync(themeCssPath(), "utf8");

/** Remove every @media block, leaving only the unconditional base rules. */
function baseRules(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; i++) {
    if (!source.startsWith("@media", i)) {
      out += source[i];
      continue;
    }
    let depth = 0;
    let j = source.indexOf("{", i);
    for (; j < source.length; j++) {
      if (source[j] === "{") depth++;
      else if (source[j] === "}" && --depth === 0) break;
    }
    i = j;
  }
  return out;
}

function block(source: string, opener: string): string {
  const start = source.indexOf(opener);
  expect(start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  let i = source.indexOf("{", start);
  const from = i;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) break;
  }
  return source.slice(from + 1, i);
}

const reducedMotion = block(css, "@media (prefers-reduced-motion: reduce)");

function hexToken(root: string, name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(root);
  expect(match, `${name} must be a six-digit hex color`).not.toBeNull();
  return match![1];
}

function contrast(left: string, right: string): number {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const [r, g, b] = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const values = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("the unread dot targets the avatar root itself", () => {
  expect(css).toContain('.bot-avatar[data-state="unread"]::after');
  expect(css).not.toContain('[data-state="unread"] .bot-avatar::after');
});

test("the no-bot shell drops the right-rail track", () => {
  expect(css).toContain(".app--no-rail");
  expect(baseRules(css)).toMatch(/\.app--no-rail\s*\{[^}]*grid-template-columns:\s*260px 1fr;/);
});

test("the drawer backdrop is an overlay at every viewport width", () => {
  const base = block(baseRules(css), ".drawer-backdrop {");
  expect(base).toContain("position: fixed");
  expect(base).toContain("inset: 0");
  expect(base).toContain("z-index: var(--z-drawer-backdrop)");
});

test("drawers sit above the backdrop and below modal surfaces", () => {
  const root = block(css, ":root {");
  const value = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)`).exec(root)![1]);

  expect(value("--z-drawer-backdrop")).toBeLessThan(value("--z-drawer"));
  expect(value("--z-drawer")).toBeLessThan(value("--z-dialog"));
  expect(value("--z-dialog")).toBeLessThan(value("--z-modal"));
  expect(value("--z-modal")).toBeLessThan(value("--z-onboarding"));
});

test("provider-row action cluster fills row width and shrinks on narrow viewports", () => {
  const b = block(css, ".provider-row .action-cluster {");
  // flex-shrink:0 would preserve max-content width and clip on 390 px mobile
  expect(b).not.toMatch(/flex-shrink\s*:\s*0/);
  // must span the full available width so buttons wrap inside the content box
  expect(b).toMatch(/flex\s*:\s*1\s+1\s+100%|width\s*:\s*100%|flex-basis\s*:\s*100%/);
  // must allow sub-content squeezing (prevents implicit overflow)
  expect(b).toMatch(/min-width\s*:\s*0/);
});

test("the chat header keeps the 60px Electron overlay height", () => {
  expect(css).toMatch(/--header-h:\s*60px/);
});

test("Electron rail tabs clear the full native titlebar strip without sacrificing tab width", () => {
  const overlay = block(css, ".rail-tabs--titlebar-overlay {");
  expect(overlay).toMatch(/padding-top:\s*env\(titlebar-area-height,\s*var\(--header-h\)\)/);
  expect(overlay).not.toMatch(/padding-right/);
  expect(overlay).not.toMatch(/width/);
});

test("the final streaming Markdown block abuts its caret while only paragraphs become inline", () => {
  const finalBlock = block(css, ".markdown--streaming > :has(+ .streaming-caret) {");
  const paragraph = block(css, ".markdown--streaming > p:has(+ .streaming-caret) {");
  expect(finalBlock).toMatch(/margin-bottom:\s*0/);
  expect(finalBlock).not.toMatch(/display:\s*inline/);
  expect(paragraph).toMatch(/display:\s*inline/);
});

test("normal white text on user bubbles and filled Settings actions meets WCAG AA", () => {
  const root = block(css, ":root {");
  expect(contrast(hexToken(root, "--bubble-user"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  expect(contrast(hexToken(root, "--primary-fill"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  expect(block(css, ".settings-footer button:last-child {")).toContain(
    "background: var(--primary-fill)",
  );
});

// ── reduced motion ────────────────────────────────────────────────────────

test("reduced motion disables every animated surface class", () => {
  for (const selector of [
    ".bot-avatar__motion",
    ".bubble",
    ".permission-card",
    ".rail-panel",
    ".bot-context-menu",
    ".settings-modal",
    ".onboarding-splash",
    ".new-bot-dialog",
    ".bot-editor",
    ".streaming-caret",
  ]) {
    expect(reducedMotion).toContain(selector);
  }
  expect(reducedMotion).toContain("animation: none !important");
});

test("reduced motion names no dead selectors", () => {
  const outside = css.replace(reducedMotion, "");
  const selectorText = reducedMotion
    .split("}")
    .map((chunk) => chunk.split("{")[0])
    .join(",");
  const classes = new Set(selectorText.match(/\.[a-zA-Z][a-zA-Z0-9_-]*/g) ?? []);

  expect(classes.size).toBeGreaterThan(0);
  for (const className of classes) {
    expect(outside, `${className} is only referenced inside the reduced-motion block`)
      .toContain(className);
  }
});

test("reduced motion keeps the streaming caret visible", () => {
  expect(reducedMotion).toMatch(/\.streaming-caret\s*\{[^}]*opacity:\s*1\s*!important/);
});

// ── Scrollbar contract ────────────────────────────────────────────────────────

test("scrollbar tokens are defined in :root", () => {
  const root = block(css, ":root {");
  expect(root).toContain("--scrollbar-thumb:");
  expect(root).toContain("--scrollbar-track:");
  expect(root).toContain("--scrollbar-thumb-hover:");
});

test("Firefox thin scrollbar rules are declared globally on *", () => {
  expect(css).toContain("scrollbar-width: thin");
  expect(css).toContain("scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track)");
});

test("WebKit scrollbar rules cover track, thumb, thumb:hover and corner", () => {
  expect(css).toContain("::-webkit-scrollbar {");
  expect(css).toContain("::-webkit-scrollbar-track {");
  expect(css).toContain("::-webkit-scrollbar-thumb {");
  expect(css).toContain("::-webkit-scrollbar-thumb:hover {");
  expect(css).toContain("::-webkit-scrollbar-corner {");
});
