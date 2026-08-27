import { test, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
