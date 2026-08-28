import Database from "better-sqlite3";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { newId, type RuntimeEvent } from "@localfleet/shared";

export interface Routine {
  id: string;
  botId: string;
  prompt: string;
  intervalMs: number;
  lastRunAt: number;
}

export interface Bot {
  id: string;
  name: string;
  engine: string;
  model?: string;
  system?: string;
  createdAt: string;
  pinned: boolean;
  unread: boolean;
  hidden: boolean;
}

export interface Store {
  createBot(input: { name: string; engine: string; model?: string; system?: string }): Bot;
  listBots(): Bot[];
  getBot(id: string): Bot | undefined;
  updateBot(id: string, patch: Partial<Omit<Bot, "id" | "createdAt">>): Bot;
  deleteBot(id: string): boolean;
  appendEvent(threadId: string, event: RuntimeEvent): void;
  readThread(threadId: string): RuntimeEvent[];
  createRoutine(input: { botId: string; prompt: string; intervalMs: number }): Routine;
  listRoutines(botId: string): Routine[];
  deleteRoutine(id: string): void;
  dueRoutines(now: number): Routine[];
  markRun(id: string, now: number): void;
  close(): void;
}

interface RoutineRow {
  id: string;
  botId: string;
  prompt: string;
  intervalMs: number;
  lastRunAt: number;
}

interface BotRow {
  id: string;
  name: string;
  engine: string;
  model: string | null;
  system: string | null;
  createdAt: string;
  pinned: number;
  unread: number;
  hidden: number;
}

function rowToBot(row: BotRow): Bot {
  return {
    id: row.id,
    name: row.name,
    engine: row.engine,
    model: row.model ?? undefined,
    system: row.system ?? undefined,
    createdAt: row.createdAt,
    pinned: row.pinned !== 0,
    unread: row.unread !== 0,
    hidden: row.hidden !== 0,
  };
}

function ensureBotColumn(db: Database.Database, column: "pinned" | "unread" | "hidden") {
  const columns = db
    .prepare(`PRAGMA table_info(bots)`)
    .all() as Array<{ name: string }>;
  if (columns.some((entry) => entry.name === column)) {
    return;
  }
  db.exec(`ALTER TABLE bots ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
}

export function openStore(dataDir: string): Store {
  const threadsDir = join(dataDir, "threads");
  mkdirSync(threadsDir, { recursive: true });
  const db = new Database(join(dataDir, "store.sqlite"));
  db.pragma("journal_mode = WAL");
  db.exec(
    `CREATE TABLE IF NOT EXISTS bots (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL,
      model TEXT,
      system TEXT,
      createdAt TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      unread INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0
    )`,
  );
  ensureBotColumn(db, "pinned");
  ensureBotColumn(db, "unread");
  ensureBotColumn(db, "hidden");
  db.exec(
    `CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      prompt TEXT NOT NULL,
      intervalMs INTEGER NOT NULL,
      lastRunAt INTEGER NOT NULL
    )`,
  );

  const threadPath = (threadId: string) => join(threadsDir, `${threadId}.ndjson`);

  return {
    createBot(input) {
      const bot: Bot = {
        id: newId(),
        name: input.name,
        engine: input.engine,
        model: input.model,
        system: input.system,
        createdAt: new Date().toISOString(),
        pinned: false,
        unread: false,
        hidden: false,
      };
      db.prepare(
        `INSERT INTO bots (id, name, engine, model, system, createdAt, pinned, unread, hidden)
         VALUES (@id, @name, @engine, @model, @system, @createdAt, @pinned, @unread, @hidden)`,
      ).run({
        id: bot.id,
        name: bot.name,
        engine: bot.engine,
        model: bot.model ?? null,
        system: bot.system ?? null,
        createdAt: bot.createdAt,
        pinned: bot.pinned ? 1 : 0,
        unread: bot.unread ? 1 : 0,
        hidden: bot.hidden ? 1 : 0,
      });
      return bot;
    },
    listBots() {
      const rows = db.prepare(`SELECT * FROM bots ORDER BY createdAt`).all() as BotRow[];
      return rows.map(rowToBot);
    },
    getBot(id) {
      const row = db.prepare(`SELECT * FROM bots WHERE id = ?`).get(id) as BotRow | undefined;
      return row ? rowToBot(row) : undefined;
    },
    updateBot(id, patch) {
      const current = this.getBot(id);
      if (!current) throw new Error(`bot not found: ${id}`);
      const next: Bot = { ...current, ...patch };
      db.prepare(
        `UPDATE bots
         SET name = @name,
             engine = @engine,
             model = @model,
             system = @system,
             pinned = @pinned,
             unread = @unread,
             hidden = @hidden
         WHERE id = @id`,
      ).run({
        id: next.id,
        name: next.name,
        engine: next.engine,
        model: next.model ?? null,
        system: next.system ?? null,
        pinned: next.pinned ? 1 : 0,
        unread: next.unread ? 1 : 0,
        hidden: next.hidden ? 1 : 0,
      });
      return next;
    },
    deleteBot(id) {
      return db.prepare(`DELETE FROM bots WHERE id = ?`).run(id).changes > 0;
    },
    appendEvent(threadId, event) {
      appendFileSync(threadPath(threadId), JSON.stringify(event) + "\n");
    },
    readThread(threadId) {
      let raw: string;
      try {
        raw = readFileSync(threadPath(threadId), "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw err;
      }
      return raw
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as RuntimeEvent);
    },
    createRoutine(input) {
      const routine: Routine = {
        id: newId(),
        botId: input.botId,
        prompt: input.prompt,
        intervalMs: input.intervalMs,
        lastRunAt: 0,
      };
      db.prepare(
        `INSERT INTO routines (id, botId, prompt, intervalMs, lastRunAt)
         VALUES (@id, @botId, @prompt, @intervalMs, @lastRunAt)`,
      ).run(routine);
      return routine;
    },
    listRoutines(botId) {
      return db
        .prepare(`SELECT * FROM routines WHERE botId = ? ORDER BY id`)
        .all(botId) as RoutineRow[];
    },
    deleteRoutine(id) {
      db.prepare(`DELETE FROM routines WHERE id = ?`).run(id);
    },
    dueRoutines(now) {
      return db
        .prepare(`SELECT * FROM routines WHERE lastRunAt + intervalMs <= ?`)
        .all(now) as RoutineRow[];
    },
    markRun(id, now) {
      db.prepare(`UPDATE routines SET lastRunAt = ? WHERE id = ?`).run(now, id);
    },
    close() {
      db.close();
    },
  };
}
