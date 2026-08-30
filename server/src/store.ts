import Database from "better-sqlite3";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newEventId, newId, type RuntimeEvent } from "@localfleet/shared";
import { normalizeBotName } from "./bot-name.ts";

export interface Routine {
  id: string;
  botId: string;
  prompt: string;
  intervalMs: number;
  lastRunAt: number;
}

export type RoutineProposalOperation = "create" | "update" | "delete";
export type RoutineProposalStatus = "pending" | "approved" | "rejected";

export interface RoutineProposal {
  id: string;
  botId: string;
  operation: RoutineProposalOperation;
  targetRoutineId?: string;
  prompt?: string;
  intervalMs?: number;
  reason?: string;
  status: RoutineProposalStatus;
  createdAt: string;
  decidedAt?: string;
}

export interface RoutineProposalDecision {
  proposal: RoutineProposal;
  event: RuntimeEvent;
  replayed: boolean;
}

export interface CommittedRoutineProposal extends RoutineProposal {
  proposal: RoutineProposal;
  event: RuntimeEvent;
}

export interface Bot {
  id: string;
  name: string;
  engine: string;
  model?: string;
  createdAt: string;
  pinned: boolean;
  unread: boolean;
  hidden: boolean;
}

export interface Store {
  createBot(input: { name: string; engine: string; model?: string }): Bot;
  listBots(): Bot[];
  getBot(id: string): Bot | undefined;
  updateBot(id: string, patch: Partial<Omit<Bot, "id" | "createdAt">>): Bot;
  botMemory(id: string): string;
  setBotMemory(id: string, text: string): string;
  archivedLegacyMemory(id: string): string | undefined;
  deleteBot(id: string): boolean;
  appendEvent(threadId: string, event: RuntimeEvent): void;
  readThread(threadId: string): RuntimeEvent[];
  putAttachment(input: { bytes: Buffer; mimeType: string }): { id: string; mimeType: string };
  getAttachment(id: string): { bytes: Buffer; mimeType: string } | undefined;
  createRoutine(input: { botId: string; prompt: string; intervalMs: number }): Routine;
  listRoutines(botId: string): Routine[];
  updateRoutine(botId: string, id: string, patch: { prompt?: string; intervalMs?: number }): Routine;
  deleteRoutine(id: string): void;
  createRoutineProposal(input: {
    botId: string;
    operation: RoutineProposalOperation;
    targetRoutineId?: string;
    prompt?: string;
    intervalMs?: number;
    reason?: string;
  }): CommittedRoutineProposal;
  listRoutineProposals(botId: string): RoutineProposal[];
  getRoutineProposal(id: string): RoutineProposal | undefined;
  decideRoutineProposal(
    botId: string,
    id: string,
    decision: Exclude<RoutineProposalStatus, "pending">,
  ): RoutineProposalDecision;
  pendingOutboxEvents(): RuntimeEvent[];
  markOutboxDelivered(eventId: string): void;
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

interface RoutineProposalRow {
  id: string;
  botId: string;
  operation: RoutineProposalOperation;
  targetRoutineId: string | null;
  prompt: string | null;
  intervalMs: number | null;
  reason: string | null;
  status: RoutineProposalStatus;
  createdAt: string;
  decidedAt: string | null;
}

interface BotRow {
  id: string;
  name: string;
  engine: string;
  model: string | null;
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
    createdAt: row.createdAt,
    pinned: row.pinned !== 0,
    unread: row.unread !== 0,
    hidden: row.hidden !== 0,
  };
}

function rowToRoutineProposal(row: RoutineProposalRow): RoutineProposal {
  return {
    id: row.id,
    botId: row.botId,
    operation: row.operation,
    targetRoutineId: row.targetRoutineId ?? undefined,
    prompt: row.prompt ?? undefined,
    intervalMs: row.intervalMs ?? undefined,
    reason: row.reason ?? undefined,
    status: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt ?? undefined,
  };
}

const BOT_MEMORY_MAX_BYTES = 16 * 1024;
const LEGACY_TRUNCATION_NOTE =
  "\n\n[Archived legacy memory was truncated here; deliberately curate it before use.]";

function botColumns(): string {
  return "id, name, engine, model, createdAt, pinned, unread, hidden";
}

function normalizeBotMemory(text: string): string {
  return text.trim().length === 0 ? "" : text;
}

function boundedLegacyMemory(text: string): { active: string; archive?: string } {
  if (Buffer.byteLength(text, "utf8") <= BOT_MEMORY_MAX_BYTES) {
    return { active: text };
  }

  const prefixLimit = BOT_MEMORY_MAX_BYTES - Buffer.byteLength(LEGACY_TRUNCATION_NOTE, "utf8");
  let prefix = "";
  let prefixBytes = 0;
  for (const character of text) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (prefixBytes + characterBytes > prefixLimit) break;
    prefix += character;
    prefixBytes += characterBytes;
  }
  return { active: prefix + LEGACY_TRUNCATION_NOTE, archive: text };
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
  const attachmentsDir = join(dataDir, "attachments");
  mkdirSync(attachmentsDir, { recursive: true });
  const db = new Database(join(dataDir, "store.sqlite"));
  db.pragma("foreign_keys = ON");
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
    `CREATE TABLE IF NOT EXISTS bot_memory (
      botId TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      content TEXT NOT NULL
    )`,
  );
  db.exec(
    `CREATE TABLE IF NOT EXISTS legacy_bot_memory_archive (
      botId TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
      content TEXT NOT NULL
    )`,
  );
  try {
    const migrateLegacyMemory = db.transaction(() => {
      const rows = db.prepare(
        `SELECT bots.id, bots.system, bot_memory.content AS active
         FROM bots
         LEFT JOIN bot_memory ON bot_memory.botId = bots.id
         WHERE bots.system IS NOT NULL`,
      ).all() as Array<{ id: string; system: string; active: string | null }>;
      const insertActive = db.prepare(`INSERT INTO bot_memory (botId, content) VALUES (?, ?)`);
      const replaceActive = db.prepare(`UPDATE bot_memory SET content = ? WHERE botId = ?`);
      const insertArchive = db.prepare(
        `INSERT INTO legacy_bot_memory_archive (botId, content) VALUES (?, ?)
         ON CONFLICT(botId) DO NOTHING`,
      );

      for (const row of rows) {
        if (row.active !== null && Buffer.byteLength(row.active, "utf8") <= BOT_MEMORY_MAX_BYTES) {
          continue;
        }
        const source = row.active ?? row.system;
        const migrated = boundedLegacyMemory(source);
        if (migrated.archive !== undefined) {
          insertArchive.run(row.id, row.system);
        }
        if (row.active === null) {
          insertActive.run(row.id, migrated.active);
        } else {
          replaceActive.run(migrated.active, row.id);
        }
      }
    });
    migrateLegacyMemory();
  } catch (error) {
    db.close();
    throw error;
  }
  db.exec(
    `CREATE TABLE IF NOT EXISTS routines (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      prompt TEXT NOT NULL,
      intervalMs INTEGER NOT NULL,
      lastRunAt INTEGER NOT NULL
    )`,
  );
  db.exec(
    `CREATE TABLE IF NOT EXISTS routine_proposals (
      id TEXT PRIMARY KEY,
      botId TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
      operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
      targetRoutineId TEXT,
      prompt TEXT,
      intervalMs INTEGER,
      reason TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      createdAt TEXT NOT NULL,
      decidedAt TEXT
    )`,
  );
  db.exec(
    `CREATE TABLE IF NOT EXISTS thread_events (
      eventId TEXT PRIMARY KEY,
      threadId TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS event_outbox (
      eventId TEXT PRIMARY KEY REFERENCES thread_events(eventId) ON DELETE CASCADE,
      threadId TEXT NOT NULL,
      eventType TEXT NOT NULL,
      aggregateId TEXT NOT NULL,
      payload TEXT NOT NULL,
      delivered INTEGER NOT NULL DEFAULT 0
    )`,
  );
  db.exec(
    `CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      mimeType TEXT NOT NULL,
      createdAt TEXT NOT NULL
    )`,
  );

  const threadPath = (threadId: string) => join(threadsDir, `${threadId}.ndjson`);
  const ndjsonIds = new Map<string, Set<string>>();
  const idsForThread = (threadId: string): Set<string> => {
    const cached = ndjsonIds.get(threadId);
    if (cached) return cached;
    const ids = new Set<string>();
    try {
      for (const line of readFileSync(threadPath(threadId), "utf8").split("\n").filter(Boolean)) {
        const event = JSON.parse(line) as RuntimeEvent;
        ids.add(event.eventId);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    ndjsonIds.set(threadId, ids);
    return ids;
  };
  const insertCanonicalEvent = db.prepare(
    `INSERT OR IGNORE INTO thread_events (eventId, threadId, payload) VALUES (?, ?, ?)`,
  );
  const enqueueEvent = db.prepare(
    `INSERT INTO event_outbox (eventId, threadId, eventType, aggregateId, payload, delivered)
     VALUES (?, ?, ?, ?, ?, 0)`,
  );
  const committedEvent = (
    bot: Bot,
    type: "routine.proposed" | "routine.proposal.resolved",
    proposal: RoutineProposal,
  ): RuntimeEvent => ({
    eventId: newEventId(),
    provider: bot.engine,
    providerInstanceId: bot.id,
    threadId: bot.id,
    createdAt: type === "routine.proposal.resolved" ? proposal.decidedAt! : proposal.createdAt,
    type,
    proposal: proposal as RoutineProposal & { status: "approved" | "rejected"; decidedAt: string },
  });
  const persistOutboxEvent = (event: RuntimeEvent, aggregateId: string): void => {
    const payload = JSON.stringify(event);
    insertCanonicalEvent.run(event.eventId, event.threadId, payload);
    enqueueEvent.run(event.eventId, event.threadId, event.type, aggregateId, payload);
  };

  return {
    createBot(input) {
      const bot: Bot = {
        id: newId(),
        name: normalizeBotName(input.name),
        engine: input.engine,
        model: input.model,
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
        system: null,
        createdAt: bot.createdAt,
        pinned: bot.pinned ? 1 : 0,
        unread: bot.unread ? 1 : 0,
        hidden: bot.hidden ? 1 : 0,
      });
      return bot;
    },
    listBots() {
      const rows = db.prepare(`SELECT ${botColumns()} FROM bots ORDER BY createdAt`).all() as BotRow[];
      return rows.map(rowToBot);
    },
    getBot(id) {
      const row = db.prepare(`SELECT ${botColumns()} FROM bots WHERE id = ?`).get(id) as BotRow | undefined;
      return row ? rowToBot(row) : undefined;
    },
    updateBot(id, patch) {
      const current = this.getBot(id);
      if (!current) throw new Error(`bot not found: ${id}`);
      const next: Bot = {
        ...current,
        ...patch,
        ...(patch.name !== undefined ? { name: normalizeBotName(patch.name) } : {}),
      };
      db.prepare(
        `UPDATE bots
         SET name = @name,
             engine = @engine,
             model = @model,
             pinned = @pinned,
             unread = @unread,
             hidden = @hidden
         WHERE id = @id`,
      ).run({
        id: next.id,
        name: next.name,
        engine: next.engine,
        model: next.model ?? null,
        pinned: next.pinned ? 1 : 0,
        unread: next.unread ? 1 : 0,
        hidden: next.hidden ? 1 : 0,
      });
      return next;
    },
    botMemory(id) {
      if (!this.getBot(id)) throw new Error(`bot not found: ${id}`);
      const row = db.prepare(`SELECT content FROM bot_memory WHERE botId = ?`).get(id) as
        | { content: string }
        | undefined;
      return row ? boundedLegacyMemory(row.content).active : "";
    },
    setBotMemory(id, text) {
      if (!this.getBot(id)) throw new Error(`bot not found: ${id}`);
      const normalized = normalizeBotMemory(text);
      const size = Buffer.byteLength(normalized, "utf8");
      if (size > BOT_MEMORY_MAX_BYTES) {
        throw new Error(`bot memory exceeds ${BOT_MEMORY_MAX_BYTES} UTF-8 bytes`);
      }
      db.prepare(
        `INSERT INTO bot_memory (botId, content) VALUES (?, ?)
         ON CONFLICT(botId) DO UPDATE SET content = excluded.content`,
      ).run(id, normalized);
      return normalized;
    },
    archivedLegacyMemory(id) {
      if (!this.getBot(id)) throw new Error(`bot not found: ${id}`);
      const row = db.prepare(`SELECT content FROM legacy_bot_memory_archive WHERE botId = ?`).get(id) as
        | { content: string }
        | undefined;
      return row?.content;
    },
    deleteBot(id) {
      return db.prepare(`DELETE FROM bots WHERE id = ?`).run(id).changes > 0;
    },
    appendEvent(threadId, event) {
      insertCanonicalEvent.run(event.eventId, threadId, JSON.stringify(event));
      const ids = idsForThread(threadId);
      if (ids.has(event.eventId)) return;
      appendFileSync(threadPath(threadId), JSON.stringify(event) + "\n");
      ids.add(event.eventId);
    },
    readThread(threadId) {
      const byId = new Map<string, RuntimeEvent>();
      try {
        const raw = readFileSync(threadPath(threadId), "utf8");
        for (const line of raw.split("\n").filter(Boolean)) {
          const event = JSON.parse(line) as RuntimeEvent;
          byId.set(event.eventId, event);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
      const rows = db.prepare(`SELECT payload FROM thread_events WHERE threadId = ?`).all(threadId) as Array<{ payload: string }>;
      for (const row of rows) {
        const event = JSON.parse(row.payload) as RuntimeEvent;
        byId.set(event.eventId, event);
      }
      return [...byId.values()].sort(
        (left, right) => left.createdAt.localeCompare(right.createdAt) || left.eventId.localeCompare(right.eventId),
      );
    },
    putAttachment({ bytes, mimeType }) {
      const id = newId();
      writeFileSync(join(attachmentsDir, id), bytes);
      db.prepare(`INSERT INTO attachments (id, mimeType, createdAt) VALUES (?, ?, ?)`).run(
        id,
        mimeType,
        new Date().toISOString(),
      );
      return { id, mimeType };
    },
    getAttachment(id) {
      const row = db.prepare(`SELECT mimeType FROM attachments WHERE id = ?`).get(id) as
        | { mimeType: string }
        | undefined;
      if (!row) return undefined;
      try {
        return { bytes: readFileSync(join(attachmentsDir, id)), mimeType: row.mimeType };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw err;
      }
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
    updateRoutine(botId, id, patch) {
      const current = db.prepare(`SELECT * FROM routines WHERE id = ? AND botId = ?`).get(id, botId) as
        | RoutineRow
        | undefined;
      if (!current) throw new Error("routine not found");
      const next = { ...current, ...patch };
      db.prepare(`UPDATE routines SET prompt = ?, intervalMs = ? WHERE id = ? AND botId = ?`)
        .run(next.prompt, next.intervalMs, id, botId);
      return next;
    },
    deleteRoutine(id) {
      db.prepare(`DELETE FROM routines WHERE id = ?`).run(id);
    },
    createRoutineProposal(input) {
      const bot = this.getBot(input.botId);
      if (!bot) throw new Error(`bot not found: ${input.botId}`);
      return db.transaction((): CommittedRoutineProposal => {
        const proposal: RoutineProposal = {
          id: newId(),
          botId: input.botId,
          operation: input.operation,
          targetRoutineId: input.targetRoutineId,
          prompt: input.prompt,
          intervalMs: input.intervalMs,
          reason: input.reason,
          status: "pending",
          createdAt: new Date().toISOString(),
        };
        db.prepare(
          `INSERT INTO routine_proposals
            (id, botId, operation, targetRoutineId, prompt, intervalMs, reason, status, createdAt, decidedAt)
           VALUES (@id, @botId, @operation, @targetRoutineId, @prompt, @intervalMs, @reason, @status, @createdAt, @decidedAt)`,
        ).run({
          ...proposal,
          targetRoutineId: proposal.targetRoutineId ?? null,
          prompt: proposal.prompt ?? null,
          intervalMs: proposal.intervalMs ?? null,
          reason: proposal.reason ?? null,
          decidedAt: null,
        });
        const event = committedEvent(bot, "routine.proposed", proposal);
        persistOutboxEvent(event, proposal.id);
        return { ...proposal, proposal, event };
      })();
    },
    listRoutineProposals(botId) {
      return (db.prepare(`SELECT * FROM routine_proposals WHERE botId = ? ORDER BY createdAt, id`).all(botId) as RoutineProposalRow[])
        .map(rowToRoutineProposal);
    },
    getRoutineProposal(id) {
      const row = db.prepare(`SELECT * FROM routine_proposals WHERE id = ?`).get(id) as
        | RoutineProposalRow
        | undefined;
      return row ? rowToRoutineProposal(row) : undefined;
    },
    decideRoutineProposal(botId, id, decision) {
      return db.transaction((): RoutineProposalDecision => {
        const row = db.prepare(`SELECT * FROM routine_proposals WHERE id = ? AND botId = ?`).get(id, botId) as
          | RoutineProposalRow
          | undefined;
        if (!row) throw new Error("routine proposal not found");
        const proposal = rowToRoutineProposal(row);
        if (proposal.status !== "pending") {
          if (proposal.status === decision) {
            const eventRow = db.prepare(
              `SELECT payload FROM event_outbox WHERE aggregateId = ? AND eventType = 'routine.proposal.resolved'`,
            ).get(proposal.id) as { payload: string } | undefined;
            if (!eventRow) throw new Error("routine proposal resolution event not found");
            return { proposal, event: JSON.parse(eventRow.payload) as RuntimeEvent, replayed: true };
          }
          throw new Error("routine proposal decision conflicts with its existing status");
        }

        if (decision === "approved") {
          if (proposal.operation === "create") {
            db.prepare(
              `INSERT INTO routines (id, botId, prompt, intervalMs, lastRunAt) VALUES (?, ?, ?, ?, 0)`,
            ).run(newId(), botId, proposal.prompt, proposal.intervalMs);
          } else {
            const target = db.prepare(`SELECT * FROM routines WHERE id = ? AND botId = ?`)
              .get(proposal.targetRoutineId, botId) as RoutineRow | undefined;
            if (!target) throw new Error("routine not found");
            if (proposal.operation === "update") {
              db.prepare(`UPDATE routines SET prompt = ?, intervalMs = ? WHERE id = ? AND botId = ?`).run(
                proposal.prompt ?? target.prompt,
                proposal.intervalMs ?? target.intervalMs,
                target.id,
                botId,
              );
            } else {
              db.prepare(`DELETE FROM routines WHERE id = ? AND botId = ?`).run(target.id, botId);
            }
          }
        }

        const decidedAt = new Date().toISOString();
        db.prepare(`UPDATE routine_proposals SET status = ?, decidedAt = ? WHERE id = ? AND status = 'pending'`)
          .run(decision, decidedAt, id);
        const resolved = { ...proposal, status: decision, decidedAt };
        const bot = this.getBot(botId)!;
        const event = committedEvent(bot, "routine.proposal.resolved", resolved);
        persistOutboxEvent(event, proposal.id);
        return { proposal: resolved, event, replayed: false };
      })();
    },
    pendingOutboxEvents() {
      return (db.prepare(`SELECT payload FROM event_outbox WHERE delivered = 0 ORDER BY rowid`).all() as Array<{ payload: string }>)
        .map((row) => JSON.parse(row.payload) as RuntimeEvent);
    },
    markOutboxDelivered(eventId) {
      db.prepare(`UPDATE event_outbox SET delivered = 1 WHERE eventId = ?`).run(eventId);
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
