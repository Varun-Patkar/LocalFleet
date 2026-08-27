import { test, expect } from "vitest";
import { ContainerManager } from "./manager.ts";

test("ensureFor runs one container per bot bind-mounting the shared volume", async () => {
  const calls: string[][] = [];
  const run = async (args: string[]) => { calls.push(args); return { stdout: args.includes("inspect") ? "" : "ok" }; };
  const mgr = new ContainerManager(run, "/data");
  const info = await mgr.ensureFor("bot-1");
  expect(info.containerName).toBe("localfleet-bot-1");
  const runCall = calls.find((c) => c[0] === "run")!;
  expect(runCall.join(" ")).toContain("/data/fleet-workspace");
  expect(runCall.join(" ")).toContain("/workspace");
  // second call reuses (no duplicate run)
  await mgr.ensureFor("bot-1");
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(1);
});
