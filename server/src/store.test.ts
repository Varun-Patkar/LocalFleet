import { test, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openStore } from "./store.ts";
import { newEventId } from "@localfleet/shared";

let dir: string;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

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
