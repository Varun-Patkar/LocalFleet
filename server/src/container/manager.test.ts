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
  // The viewer port must be bound to loopback only (B1).
  const pIdx = runCall.indexOf("-p");
  expect(runCall[pIdx + 1].startsWith("127.0.0.1:")).toBe(true);
  expect(runCall[pIdx + 1]).toBe(`127.0.0.1:${info.viewerPort}:6901`);
  // second call reuses (no duplicate run)
  await mgr.ensureFor("bot-1");
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(1);
});

test("ensureFor creates when inspect rejects (real docker is missing), reuses when present", async () => {
  const calls: string[][] = [];
  let inspectSucceeds = false;
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "inspect") {
      // Real `docker inspect` of a missing container exits non-zero → rejects.
      if (!inspectSucceeds) throw new Error("Error: No such object: localfleet-bot-1");
      return { stdout: "localfleet-bot-1\n" };
    }
    return { stdout: "ok" };
  };
  const mgr = new ContainerManager(run, "/data");
  await mgr.ensureFor("bot-1");
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(1);

  // Simulate a harness restart: fresh manager, container now present.
  inspectSucceeds = true;
  const mgr2 = new ContainerManager(run, "/data");
  await mgr2.ensureFor("bot-1");
  expect(calls.filter((c) => c[0] === "run")).toHaveLength(1);
});

test("ensureFor rejects a hostile botId (path traversal / slash)", async () => {
  const mgr = new ContainerManager(async () => ({ stdout: "" }), "/data");
  await expect(mgr.ensureFor("../../escape")).rejects.toThrow(/invalid botId/);
  await expect(mgr.ensureFor("a/b")).rejects.toThrow(/invalid botId/);
});
