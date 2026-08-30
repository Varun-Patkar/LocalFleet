import { test, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openStore } from "./store.ts";
import { newEventId } from "@localfleet/shared";

let dir: string;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

const LEGACY_TRUNCATION_NOTE =
  "\n\n[Archived legacy memory was truncated here; deliberately curate it before use.]";

function createLegacyBot(content: string): void {
  const db = new Database(join(dir, "store.sqlite"));
  db.exec(
    `CREATE TABLE bots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL,
      model TEXT,
      system TEXT,
      createdAt TEXT NOT NULL
    )`,
  );
  db.prepare(
    `INSERT INTO bots (id, name, engine, model, system, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run("bot-1", "Legacy", "lmstudio", null, content, "2026-08-28T00:00:00.000Z");
  db.close();
}

test("create and list bots", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const s = openStore(dir);
  const bot = s.createBot({ name: "Analytics", engine: "lmstudio" });
  expect(s.getBot(bot.id)?.name).toBe("Analytics");
  expect(s.listBots()).toHaveLength(1);
  s.close();
});

test("append and read transcript", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const s = openStore(dir);
  s.appendEvent("t1", { eventId: newEventId(), provider: "fake", threadId: "t1", createdAt: "now", type: "turn.started" });
  expect(s.readThread("t1")).toHaveLength(1);
  s.close();
});

test("migrates legacy system text into private memory without exposing it on the bot", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const db = new Database(join(dir, "store.sqlite"));
  db.exec(
    `CREATE TABLE bots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL,
      model TEXT,
      system TEXT,
      createdAt TEXT NOT NULL
    )`,
  );
  db.prepare(
    `INSERT INTO bots (id, name, engine, model, system, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run("bot-1", "Legacy", "lmstudio", "m1", "  preserve this exactly\n", "2026-08-28T00:00:00.000Z");
  db.close();

  const s = openStore(dir);
  expect(s.getBot("bot-1")).toEqual({
    id: "bot-1",
    name: "Legacy",
    engine: "lmstudio",
    model: "m1",
    createdAt: "2026-08-28T00:00:00.000Z",
    pinned: false,
    unread: false,
    hidden: false,
  });
  expect(s.botMemory("bot-1")).toBe("  preserve this exactly\n");
  expect(JSON.stringify(s.getBot("bot-1"))).not.toContain("preserve this exactly");
  s.close();
});

test("legacy migration is idempotent and does not overwrite curated memory", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const db = new Database(join(dir, "store.sqlite"));
  db.exec(
    `CREATE TABLE bots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL,
      model TEXT,
      system TEXT,
      createdAt TEXT NOT NULL
    )`,
  );
  db.prepare(
    `INSERT INTO bots (id, name, engine, model, system, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run("bot-1", "Legacy", "lmstudio", null, "legacy", "2026-08-28T00:00:00.000Z");
  db.close();

  const first = openStore(dir);
  expect(first.botMemory("bot-1")).toBe("legacy");
  expect(first.setBotMemory("bot-1", "curated")).toBe("curated");
  first.close();

  const second = openStore(dir);
  expect(second.botMemory("bot-1")).toBe("curated");
  second.close();
});

test("legacy migration keeps an exact 16 KiB value fully active without an archive", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const legacy = "a".repeat(16 * 1024);
  createLegacyBot(legacy);

  const s = openStore(dir);
  expect(s.botMemory("bot-1")).toBe(legacy);
  expect(s.archivedLegacyMemory("bot-1")).toBeUndefined();
  s.close();
});

test("legacy migration bounds ASCII overflow and retains the complete source privately", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const legacy = "a".repeat(16 * 1024 + 37);
  const prefixBytes = 16 * 1024 - Buffer.byteLength(LEGACY_TRUNCATION_NOTE, "utf8");
  createLegacyBot(legacy);

  const s = openStore(dir);
  expect(s.botMemory("bot-1")).toBe("a".repeat(prefixBytes) + LEGACY_TRUNCATION_NOTE);
  expect(Buffer.byteLength(s.botMemory("bot-1"), "utf8")).toBe(16 * 1024);
  expect(s.archivedLegacyMemory("bot-1")).toBe(legacy);
  s.close();

  const db = new Database(join(dir, "store.sqlite"), { readonly: true });
  expect((db.prepare(`SELECT system FROM bots WHERE id = ?`).get("bot-1") as { system: string }).system).toBe(legacy);
  db.close();
});

test("legacy migration truncates multibyte overflow only between Unicode code points", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const legacy = "🙂".repeat(5_000);
  const prefixBytes = 16 * 1024 - Buffer.byteLength(LEGACY_TRUNCATION_NOTE, "utf8");
  const expectedPrefix = "🙂".repeat(Math.floor(prefixBytes / 4));
  createLegacyBot(legacy);

  const s = openStore(dir);
  const active = s.botMemory("bot-1");
  expect(active).toBe(expectedPrefix + LEGACY_TRUNCATION_NOTE);
  expect(active).not.toContain("�");
  expect(Buffer.byteLength(active, "utf8")).toBeLessThanOrEqual(16 * 1024);
  expect(s.archivedLegacyMemory("bot-1")).toBe(legacy);
  s.close();
});

test("overflow migration is idempotent and never replaces curated active memory", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const legacy = "x".repeat(17 * 1024);
  createLegacyBot(legacy);

  const first = openStore(dir);
  expect(first.archivedLegacyMemory("bot-1")).toBe(legacy);
  first.setBotMemory("bot-1", "curated");
  first.close();

  const second = openStore(dir);
  expect(second.botMemory("bot-1")).toBe("curated");
  expect(second.archivedLegacyMemory("bot-1")).toBe(legacy);
  second.close();
});

test("legacy migration rolls back its archive when the active write fails", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const legacy = "x".repeat(17 * 1024);
  createLegacyBot(legacy);
  const setup = new Database(join(dir, "store.sqlite"));
  setup.exec(
    `CREATE TABLE bot_memory (
      botId TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      content TEXT NOT NULL
    );
    CREATE TABLE legacy_bot_memory_archive (
      botId TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      content TEXT NOT NULL
    );
    CREATE TRIGGER fail_legacy_active_write
    BEFORE INSERT ON bot_memory
    BEGIN
      SELECT RAISE(ABORT, 'forced active migration failure');
    END;`,
  );
  setup.close();

  expect(() => openStore(dir)).toThrow("forced active migration failure");

  const inspect = new Database(join(dir, "store.sqlite"), { readonly: true });
  expect((inspect.prepare(`SELECT count(*) AS count FROM legacy_bot_memory_archive`).get() as { count: number }).count).toBe(0);
  expect((inspect.prepare(`SELECT system FROM bots WHERE id = ?`).get("bot-1") as { system: string }).system).toBe(legacy);
  inspect.close();
});

test("private bot memory normalizes blank content and reports missing bots", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const s = openStore(dir);
  const bot = s.createBot({ name: "Analytics", engine: "lmstudio" });

  expect(s.botMemory(bot.id)).toBe("");
  expect(s.setBotMemory(bot.id, " \r\n\t ")).toBe("");
  expect(s.botMemory(bot.id)).toBe("");
  expect(() => s.botMemory("missing")).toThrow("bot not found: missing");
  expect(() => s.setBotMemory("missing", "memory")).toThrow("bot not found: missing");
  s.close();
});

test("private bot memory enforces its UTF-8 byte bound", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const s = openStore(dir);
  const bot = s.createBot({ name: "Analytics", engine: "lmstudio" });

  expect(s.setBotMemory(bot.id, "a".repeat(16 * 1024))).toHaveLength(16 * 1024);
  expect(() => s.setBotMemory(bot.id, "é".repeat(8 * 1024 + 1))).toThrow(
    "bot memory exceeds 16384 UTF-8 bytes",
  );
  expect(s.botMemory(bot.id)).toHaveLength(16 * 1024);
  s.close();
});

test("updates and deletes bot presentation fields", () => {
  dir = mkdtempSync(join(tmpdir(), "lf-"));
  const s = openStore(dir);
  const bot = s.createBot({ name: "Analytics", engine: "lmstudio", model: "m1" });

  const updated = s.updateBot(bot.id, { pinned: true, unread: true });
  expect(updated).toMatchObject({ pinned: true, unread: true, hidden: false });
  expect(s.getBot(bot.id)).toMatchObject({ pinned: true, unread: true, hidden: false });
  expect(s.deleteBot(bot.id)).toBe(true);
  expect(s.getBot(bot.id)).toBeUndefined();
  expect(s.deleteBot(bot.id)).toBe(false);
  s.close();
});
