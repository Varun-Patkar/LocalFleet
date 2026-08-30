import { afterEach, test, expect, vi } from "vitest";
import { mergeEvents, reduce, sortBots, useFleetStore } from "./store.ts";
import type { EngineDescription } from "@localfleet/shared";
import type { Bot, PublicConfig } from "./api.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function bot(id: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name: `Bot ${id}`,
    engine: "lmstudio",
    createdAt: `2026-08-01T${id.padStart(2, "0")}:00:00.000Z`,
    pinned: false,
    unread: false,
    hidden: false,
    ...overrides,
  };
}

function event(eventId: string, createdAt: string) {
  return {
    eventId,
    provider: "fake",
    threadId: "bot-2",
    createdAt,
    type: "item.completed",
    itemType: "assistant_text",
    text: eventId,
  } as any;
}

afterEach(() => {
  useFleetStore.setState({
    bots: [],
    threads: {},
    streaming: {},
    activeBot: null,
    engines: [],
    config: null,
    settingsOpen: false,
    settingsSection: null,
    onboardingVisible: false,
    setupError: null,
  });
  localStorage.clear();
  vi.restoreAllMocks();
});

test("content.delta accumulates assistant text per thread", () => {
  let s = { threads: {} as Record<string, string> };
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "He" } as any);
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "llo" } as any);
  expect(s.threads["t1"]).toBe("Hello");
});

test("mergeEvents deduplicates history and live events by eventId", () => {
  const history = [event("e1", "2026-08-28T10:00:00.000Z")];
  const live = [event("e2", "2026-08-28T10:00:01.000Z")];

  expect(mergeEvents(live, [...history, live[0]])).toEqual([history[0], live[0]]);
});

test("selectBot persists the active bot id in localStorage", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [] }) as typeof fetch,
  );

  await useFleetStore.getState().selectBot("bot-2");

  expect(localStorage.getItem("localfleet.activeBot")).toBe("bot-2");
});

test("selectBot(null) removes activeBot from localStorage", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => [] }) as typeof fetch,
  );
  localStorage.setItem("localfleet.activeBot", "old-bot");

  await useFleetStore.getState().selectBot(null);

  expect(localStorage.getItem("localfleet.activeBot")).toBeNull();
  expect(useFleetStore.getState().activeBot).toBeNull();
});

test("loadSetup shows onboarding when no provider available even if dismissed key is set", async () => {
  localStorage.setItem("localfleet.onboardingDismissed", "true");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { engine: "lmstudio", displayName: "LM Studio", access: "custom", state: "unavailable", models: { default: "", options: [] } },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ lmstudio: { url: "" }, openaiCompat: { url: "", apiKeyConfigured: false }, defaults: {} }),
      }) as typeof fetch,
  );

  await useFleetStore.getState().loadSetup();

  expect(useFleetStore.getState().onboardingVisible).toBe(true);
});

test("loadSetup hides onboarding when provider available and dismissed key is set", async () => {
  localStorage.setItem("localfleet.onboardingDismissed", "true");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { engine: "ghcp", displayName: "GitHub Copilot", access: "subscription", state: "available", models: { default: "", options: [] } },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ lmstudio: { url: "" }, openaiCompat: { url: "", apiKeyConfigured: false }, defaults: {} }),
      }) as typeof fetch,
  );

  await useFleetStore.getState().loadSetup();

  expect(useFleetStore.getState().onboardingVisible).toBe(false);
});

test("dismissOnboarding stores dismissed key and hides splash when provider available", () => {
  const engine: EngineDescription = {
    engine: "ghcp",
    displayName: "GitHub Copilot",
    access: "subscription",
    state: "available",
    models: { default: "", options: [] },
  };
  useFleetStore.setState({ engines: [engine], onboardingVisible: true });

  useFleetStore.getState().dismissOnboarding();

  expect(localStorage.getItem("localfleet.onboardingDismissed")).toBe("true");
  expect(useFleetStore.getState().onboardingVisible).toBe(false);
});

test("dismissOnboarding is no-op when no provider available", () => {
  const engine: EngineDescription = {
    engine: "lmstudio",
    displayName: "LM Studio",
    access: "custom",
    state: "unavailable",
    models: { default: "", options: [] },
  };
  useFleetStore.setState({ engines: [engine], onboardingVisible: true });

  useFleetStore.getState().dismissOnboarding();

  expect(localStorage.getItem("localfleet.onboardingDismissed")).toBeNull();
  expect(useFleetStore.getState().onboardingVisible).toBe(true);
});

test("openSettings sets settingsOpen and section", () => {
  useFleetStore.getState().openSettings("lmstudio");
  const state = useFleetStore.getState();
  expect(state.settingsOpen).toBe(true);
  expect(state.settingsSection).toBe("lmstudio");
});

test("loadSetup fetch rejection sets setupError and shows onboarding", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("connection refused")) as typeof fetch,
  );

  await useFleetStore.getState().loadSetup();

  const state = useFleetStore.getState();
  expect(state.setupError).toBe("connection refused");
  expect(state.onboardingVisible).toBe(true);
});

test("loadSetup success after a prior failure clears setupError", async () => {
  useFleetStore.setState({ setupError: "previous error", onboardingVisible: true });
  localStorage.setItem("localfleet.onboardingDismissed", "true");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { engine: "ghcp", displayName: "GitHub Copilot", access: "subscription", state: "available", models: { default: "", options: [] } },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ lmstudio: { url: "" }, openaiCompat: { url: "", apiKeyConfigured: false }, defaults: {} }),
      }) as typeof fetch,
  );

  await useFleetStore.getState().loadSetup();

  const state = useFleetStore.getState();
  expect(state.setupError).toBeNull();
  expect(state.onboardingVisible).toBe(false);
});

test("an older loadSetup completion cannot overwrite a newer result", async () => {
  const oldEngines = deferred<Response>();
  const oldConfig = deferred<Response>();
  const newEngines = deferred<Response>();
  const newConfig = deferred<Response>();
  const engineResponses = [oldEngines.promise, newEngines.promise];
  const configResponses = [oldConfig.promise, newConfig.promise];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const queue = String(input) === "/engines" ? engineResponses : configResponses;
      return queue.shift()!;
    }) as typeof fetch,
  );

  const older = useFleetStore.getState().loadSetup();
  const newer = useFleetStore.getState().loadSetup();
  const currentEngines = [
    { engine: "ghcp", displayName: "New", access: "subscription", state: "available", models: { default: "new-model", options: [] } },
  ] as EngineDescription[];
  const currentConfig: PublicConfig = {
    lmstudio: { url: "http://new.example/v1" },
    openaiCompat: { url: "https://new.example/v1", apiKeyConfigured: false },
    defaults: { ghcp: "new-model" },
  };
  newEngines.resolve({ ok: true, json: async () => currentEngines } as Response);
  newConfig.resolve({ ok: true, json: async () => currentConfig } as Response);
  await newer;

  oldEngines.resolve({ ok: true, json: async () => [] } as Response);
  oldConfig.resolve({
    ok: true,
    json: async () => ({
      lmstudio: { url: "http://old.example/v1" },
      openaiCompat: { url: "https://old.example/v1", apiKeyConfigured: false },
      defaults: {},
    }),
  } as Response);
  await older;

  expect(useFleetStore.getState().engines).toEqual(currentEngines);
  expect(useFleetStore.getState().config).toEqual(currentConfig);
});

// ── setup surface exclusivity ─────────────────────────────────────────────
test("a failing loadSetup while Settings is open does not open onboarding", async () => {
  useFleetStore.setState({ settingsOpen: true, settingsSection: "lmstudio" });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")) as typeof fetch);

  await useFleetStore.getState().loadSetup();

  const state = useFleetStore.getState();
  expect(state.setupError).toBe("connection refused");
  expect(state.onboardingVisible).toBe(false);
  expect(state.settingsOpen).toBe(true);
});

test("a successful loadSetup while Settings is open does not open onboarding", async () => {
  useFleetStore.setState({ settingsOpen: true });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { engine: "lmstudio", displayName: "LM Studio", access: "custom", state: "unavailable", models: { default: "", options: [] } },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ lmstudio: { url: "" }, openaiCompat: { url: "", apiKeyConfigured: false }, defaults: {} }),
      }) as typeof fetch,
  );

  await useFleetStore.getState().loadSetup();

  expect(useFleetStore.getState().onboardingVisible).toBe(false);
  expect(useFleetStore.getState().settingsOpen).toBe(true);
});

// ── createBotAction ───────────────────────────────────────────────────────
test("createBotAction appends the created bot to the list", async () => {
  const created = bot("b9", { name: "Fresh" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => created }) as typeof fetch);
  useFleetStore.setState({ bots: [bot("b1")] });

  const result = await useFleetStore.getState().createBotAction({ name: "Fresh", engine: "lmstudio" });

  expect(result).toEqual(created);
  expect(useFleetStore.getState().bots.map((b) => b.id)).toEqual(["b1", "b9"]);
});

// ── sortBots ──────────────────────────────────────────────────────────────
test("sortBots filters hidden bots and sorts pinned-first within stable creation order", () => {
  const bots = [
    bot("01", { pinned: false }),
    bot("02", { pinned: true }),
    bot("03", { hidden: true }),
    bot("04", { pinned: true }),
  ];
  expect(sortBots(bots).map((b) => b.id)).toEqual(["02", "04", "01"]);
});

test("sortBots returns empty array when all bots are hidden", () => {
  expect(sortBots([bot("01", { hidden: true })])).toEqual([]);
});

// ── patchBotAction ────────────────────────────────────────────────────────
test("patchBotAction replaces the bot in the list after successful PATCH", async () => {
  const original = bot("b1", { name: "Old" });
  const updated = { ...original, name: "New", pinned: true };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => updated }) as typeof fetch);
  useFleetStore.setState({ bots: [original] });

  await useFleetStore.getState().patchBotAction("b1", { name: "New", pinned: true });

  expect(useFleetStore.getState().bots[0]).toEqual(updated);
});

// ── deleteBotAction ───────────────────────────────────────────────────────
test("deleteBotAction removes the bot and clears activeBot when it was active", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }) as typeof fetch);
  useFleetStore.setState({ bots: [bot("b1")], activeBot: "b1" });
  localStorage.setItem("localfleet.activeBot", "b1");

  await useFleetStore.getState().deleteBotAction("b1");

  expect(useFleetStore.getState().bots).toHaveLength(0);
  expect(useFleetStore.getState().activeBot).toBeNull();
  expect(localStorage.getItem("localfleet.activeBot")).toBeNull();
});

test("deleteBotAction leaves activeBot unchanged when a different bot is deleted", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }) as typeof fetch);
  useFleetStore.setState({ bots: [bot("b1"), bot("b2")], activeBot: "b2" });

  await useFleetStore.getState().deleteBotAction("b1");

  expect(useFleetStore.getState().bots.map((b) => b.id)).toEqual(["b2"]);
  expect(useFleetStore.getState().activeBot).toBe("b2");
});

// ── duplicateBotAction ────────────────────────────────────────────────────
test("duplicateBotAction appends the returned bot to the list", async () => {
  const clone = bot("b2", { name: "Bot b1 copy" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => clone }) as typeof fetch);
  useFleetStore.setState({ bots: [bot("b1")] });

  await useFleetStore.getState().duplicateBotAction("b1");

  expect(useFleetStore.getState().bots).toHaveLength(2);
  expect(useFleetStore.getState().bots[1].name).toBe("Bot b1 copy");
});

