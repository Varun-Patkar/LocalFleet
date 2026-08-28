# LocalFleet Polish Increment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix transcript and GitHub Copilot failures, add provider and bot management, replace browser-first startup with a close-to-tray Electron app, and bring the LocalFleet interface to current OpenMausBot interaction parity.

**Architecture:** Keep the React SPA and loopback Fastify harness as separate ownership boundaries, with shared contracts in `shared`. Add a file-backed configuration repository and driver-level probe/catalog hooks behind the registry, then expose typed HTTP APIs to the web store. Electron owns the visible application window and tray lifecycle; setup scripts remain attached only until harness and renderer readiness are proven.

**Tech Stack:** TypeScript, Node.js 22+, Fastify, better-sqlite3, React 18, Zustand 5, Vitest, Testing Library, Vite, Electron 32, CSS animations, Lucide React.

**Spec:** `docs/superpowers/specs/2026-08-27-localfleet-polish-increment-design.md`

## Global Constraints

- Bind all harness, health, SSE, and computer-viewer endpoints to loopback only.
- Never return the remote OpenAI-compatible API key from `GET /config`; expose only `apiKeyConfigured: boolean`.
- Preserve Apache-2.0 attribution in `third_party/NOTICE` and adapted source headers.
- Use one GitHub Copilot process per bot and pass MCP configuration as `--additional-mcp-config @<path>`.
- The LocalFleet UI opens in Electron; only external HTTP(S) links open in the default browser.
- Window close hides LocalFleet to the tray; only tray **Exit** performs graceful shutdown and quits.
- Setup remains foreground through checks/build/readiness, detaches on success, and leaves readable terminal output on failure.
- Respect `prefers-reduced-motion` while preserving state and progress feedback.
- Light theme, OS-login auto-start, selectable browser/desktop modes, packaging, and signing remain out of scope.

---

### Task 1: Persist User Messages Through the Canonical Turn Path

**Files:**
- Modify: `shared/src/events.ts`
- Modify: `server/src/app.ts`
- Modify: `server/src/index.ts`
- Modify: `server/src/app.test.ts`
- Modify: `web/src/components/Thread.tsx`
- Modify: `web/src/components/Thread.test.tsx`

**Interfaces:**
- Produces: `RuntimeEvent` variant `{ type: "item.completed"; itemType: "user_text"; text: string }`.
- Changes: `runTurn(deps: Pick<AppDeps, "store" | "registry" | "bus" | "containers">, botId, text)` emits the user event before `adapter.sendTurn()`.
- Consumes: the existing `EventBus` persistence subscriber in `buildApp()`.

- [ ] **Step 1: Write failing server ordering and transcript tests**

Add assertions that subscribe before the request, post `"hi"`, and verify `user_text` is both the first turn event and present after reloading the thread:

```ts
const live: RuntimeEvent[] = [];
bus.subscribe((event) => live.push(event));

await app.inject({
  method: "POST",
  url: `/threads/${id}/turns`,
  payload: { text: "hi" },
});

expect(live[0]).toMatchObject({
  type: "item.completed",
  itemType: "user_text",
  text: "hi",
  threadId: id,
});
expect(store.readThread(id)[0]).toMatchObject({ itemType: "user_text", text: "hi" });
```

- [ ] **Step 2: Run the server test and confirm the missing event**

Run: `pnpm exec vitest run server/src/app.test.ts`

Expected: FAIL because no `user_text` event is emitted or persisted.

- [ ] **Step 3: Extend the event union and emit before driver execution**

Add the event variant and update `runTurn`:

```ts
| { type: "item.completed"; itemType: "user_text"; text: string }
```

```ts
const userEvent: RuntimeEvent = {
  eventId: newEventId(),
  provider: bot.engine,
  providerInstanceId: botId,
  threadId: botId,
  createdAt: new Date().toISOString(),
  type: "item.completed",
  itemType: "user_text",
  text,
};
bus.emit(userEvent);
const result = await instance.adapter.sendTurn({
  threadId: botId,
  text,
  system: bot.system,
  model: bot.model,
  ...(withComputer ? { integrations: { localComputer: computerIntegration(info) } } : {}),
});
```

Pass `bus` from both the HTTP route and scheduler call in `server/src/index.ts`. Do not call `store.appendEvent()` directly; the existing bus subscriber remains the single persistence path.

- [ ] **Step 4: Run the server test and confirm ordering passes**

Run: `pnpm exec vitest run server/src/app.test.ts`

Expected: PASS with `user_text` before `turn.started`.

- [ ] **Step 5: Write the failing user-bubble component test**

```tsx
render(
  <Thread
    botId="b1"
    events={[
      {
        eventId: "e-user",
        provider: "fake",
        threadId: "b1",
        createdAt: "2026-08-28T00:00:00.000Z",
        type: "item.completed",
        itemType: "user_text",
        text: "hi",
      },
    ]}
  />,
);
expect(screen.getByText("hi").closest(".bubble-row")).toHaveClass("user");
```

- [ ] **Step 6: Run the web test and confirm the user row is absent**

Run: `pnpm exec vitest run --project web web/src/components/Thread.test.tsx`

Expected: FAIL because `toRows()` accepts only assistant, tool, and request rows.

- [ ] **Step 7: Add user rows to the transcript fold**

```ts
type Row =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; title: string }
  | { kind: "request"; id: string; req: PermissionRequest };
```

In the `item.completed` branch, push `user_text` as a separate row and clear the current assistant accumulator before rendering it.

- [ ] **Step 8: Run focused tests and commit**

Run: `pnpm exec vitest run server/src/app.test.ts && pnpm exec vitest run --project web web/src/components/Thread.test.tsx`

Expected: PASS.

```bash
git add shared/src/events.ts server/src/app.ts server/src/index.ts server/src/app.test.ts web/src/components/Thread.tsx web/src/components/Thread.test.tsx
git commit -m "fix: persist and render user messages"
```

---

### Task 2: Restore Active Bot and Merge Thread History

**Files:**
- Modify: `web/src/store.ts`
- Modify: `web/src/store.test.ts`
- Modify: `web/src/App.tsx`

**Interfaces:**
- Produces: `mergeEvents(existing: RuntimeEvent[], incoming: RuntimeEvent[]): RuntimeEvent[]`.
- Produces: store fields `activeBot: string | null`, `selectBot(botId: string | null): Promise<void>`, and `loadThread(botId: string): Promise<void>`.
- Consumes: `getThread(botId)` from `web/src/api.ts` and local storage key `localfleet.activeBot`.

- [ ] **Step 1: Write failing merge and persistence tests**

Reset Zustand and local storage between tests, then cover a live event arriving before history resolves:

```ts
const history = [event("e1", "2026-08-28T10:00:00.000Z")];
const live = [event("e2", "2026-08-28T10:00:01.000Z")];
expect(mergeEvents(live, [...history, live[0]])).toEqual([history[0], live[0]]);

await useFleetStore.getState().selectBot("bot-2");
expect(localStorage.getItem("localfleet.activeBot")).toBe("bot-2");
```

- [ ] **Step 2: Run the store test and confirm APIs are missing**

Run: `pnpm exec vitest run --project web web/src/store.test.ts`

Expected: FAIL because `mergeEvents`, `activeBot`, and `selectBot` do not exist.

- [ ] **Step 3: Implement deterministic deduplication and store-owned selection**

```ts
const ACTIVE_BOT_KEY = "localfleet.activeBot";

export function mergeEvents(existing: RuntimeEvent[], incoming: RuntimeEvent[]): RuntimeEvent[] {
  const byId = new Map<string, RuntimeEvent>();
  for (const event of [...existing, ...incoming]) byId.set(event.eventId, event);
  return [...byId.values()].sort(
    (left, right) => left.createdAt.localeCompare(right.createdAt) || left.eventId.localeCompare(right.eventId),
  );
}
```

```ts
activeBot: localStorage.getItem(ACTIVE_BOT_KEY),
selectBot: async (botId) => {
  if (botId) localStorage.setItem(ACTIVE_BOT_KEY, botId);
  else localStorage.removeItem(ACTIVE_BOT_KEY);
  set({ activeBot: botId });
  if (botId) await get().loadThread(botId);
},
loadThread: async (botId) => {
  const history = await getThread(botId);
  set((state) => ({
    threads: {
      ...state.threads,
      [botId]: mergeEvents(state.threads[botId] ?? [], history),
    },
  }));
},
```

Use `mergeEvents` inside `applyEvent` so an SSE reconnect cannot duplicate an event. In `App.tsx`, remove local `useState`, use store selection, reject a restored bot ID not returned by `listBots()`, and load the restored or selected thread.

- [ ] **Step 4: Run store and thread tests**

Run: `pnpm exec vitest run --project web web/src/store.test.ts web/src/components/Thread.test.tsx`

Expected: PASS.

- [ ] **Step 5: Typecheck and commit**

Run: `pnpm typecheck`

Expected: PASS.

```bash
git add web/src/store.ts web/src/store.test.ts web/src/App.tsx
git commit -m "fix: restore active thread history"
```

---

### Task 3: Add Persistent Write-Only Engine Configuration

**Files:**
- Create: `server/src/config-store.ts`
- Create: `server/src/config-store.test.ts`
- Modify: `server/src/config.ts`

**Interfaces:**
- Produces: `AppConfig`, `PublicConfig`, `ConfigPatch`, and `ConfigStore`.
- Produces: `openConfigStore(dataDir: string): ConfigStore` with `read()`, `publicView()`, and `update(patch)`.
- Config shape: `{ engines: { lmstudio: { url }, openaiCompat: { url, apiKey? } }, defaults: Record<string, string> }`.

- [ ] **Step 1: Write failing persistence, merge, and secret-redaction tests**

```ts
const config = openConfigStore(dir);
config.update({
  engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
  defaults: { "openai-remote": "model-a" },
});

expect(config.publicView()).toEqual({
  lmstudio: { url: "http://127.0.0.1:1234/v1" },
  openaiCompat: { url: "https://models.example/v1", apiKeyConfigured: true },
  defaults: { "openai-remote": "model-a" },
});
expect(readFileSync(join(dir, "config.json"), "utf8")).toContain("secret");
expect(JSON.stringify(config.publicView())).not.toContain("secret");
```

Also reopen the repository and verify values survive process restart. Verify a partial LM Studio URL update does not erase the remote API key.

- [ ] **Step 2: Run the focused test and confirm the repository is absent**

Run: `pnpm exec vitest run server/src/config-store.test.ts`

Expected: FAIL because `config-store.ts` does not exist.

- [ ] **Step 3: Implement defaults, atomic writes, and public projection**

```ts
export const DEFAULT_CONFIG: AppConfig = {
  engines: {
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "", apiKey: "" },
  },
  defaults: {},
};

export interface ConfigStore {
  read(): AppConfig;
  publicView(): PublicConfig;
  update(patch: ConfigPatch): AppConfig;
}
```

Write JSON to `${configPath}.tmp`, then rename it to `configPath`. Merge nested engine objects explicitly rather than spreading only the top level. Treat malformed JSON as a startup error with the config path in the message; do not silently replace it.

- [ ] **Step 4: Run config tests and typecheck**

Run: `pnpm exec vitest run server/src/config-store.test.ts && pnpm typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/config-store.ts server/src/config-store.test.ts server/src/config.ts
git commit -m "feat: persist engine configuration"
```

---

### Task 4: Describe, Probe, Refresh, and Reload Engines

**Files:**
- Modify: `shared/src/contracts.ts`
- Modify: `server/src/drivers/lmstudio.ts`
- Modify: `server/src/drivers/lmstudio.test.ts`
- Create: `server/src/drivers/openai-remote.ts`
- Modify: `server/src/drivers/ghcp.ts`
- Modify: `server/src/harness/registry.ts`
- Modify: `server/src/harness/registry.test.ts`
- Modify: `server/src/index.ts`

**Interfaces:**
- Adds optional driver hooks `probe(config, environment): Promise<ProviderSnapshot>` and `loadModels(config, environment): Promise<ModelCatalog>`.
- Produces: `EngineDescription` with `engine`, `displayName`, `access`, snapshot fields, `install`, and `models`.
- Produces: `Registry.describeEngines()`, `Registry.refreshModels(engine)`, and `Registry.reloadEngines(engines)`.
- Changes: `Registry` receives `configFor(engine: string): unknown` and uses decoded persisted config in `ensureInstance()`.
- Produces: registered `openai-remote` engine using the OpenAI-compatible driver behavior with persisted remote URL/API key configuration.

- [ ] **Step 1: Write failing registry descriptor and reload tests**

```ts
const registry = new Registry(bus, (engine) => configs[engine]);
registry.register(fakeDriver);
expect(await registry.describeEngines()).toEqual([
  expect.objectContaining({
    engine: "fake",
    displayName: "Fake",
    access: "custom",
    state: "available",
    models: { default: "fake-1", options: [{ id: "fake-1", label: "Fake" }] },
  }),
]);
```

Create an instance, call `reloadEngines(new Set(["fake"]))`, and assert its `dispose()` ran and `getInstance()` no longer returns it.

- [ ] **Step 2: Run registry tests and confirm descriptor methods are missing**

Run: `pnpm exec vitest run server/src/harness/registry.test.ts`

Expected: FAIL on missing constructor argument behavior and methods.

- [ ] **Step 3: Extend the driver SPI and registry**

```ts
export interface ProviderDriver<Config = unknown> {
  // existing members
  probe?(config: Config, environment: Record<string, string>): Promise<ProviderSnapshot>;
  loadModels?(config: Config, environment: Record<string, string>): Promise<ModelCatalog>;
}
```

```ts
export interface EngineDescription extends ProviderSnapshot {
  engine: string;
  displayName: string;
  access: EngineAccess;
  install?: EngineInstall;
  models: ModelCatalog;
}
```

`describeEngines()` must catch each engine's probe failure independently and return `{ state: "unavailable", reason }` for that engine. It must never fail the whole array. `refreshModels()` calls `loadModels` when present and otherwise returns the static catalog.

- [ ] **Step 4: Add real LM Studio probe/catalog behavior**

Extract one shared `fetchCatalog(config, environment)` helper. `probe` requests `/models` with an 8-second timeout and returns unavailable on connection or HTTP failure. `loadModels` returns the deduplicated live catalog and throws `ProviderError("model_catalog_outage", ...)` when refresh fails, while instance creation may retain its fallback catalog.

```ts
probe: async (config, environment) => {
  try {
    await fetchCatalog(config, environment);
    return { state: "available", authenticated: true, billing: "metered" };
  } catch (error) {
    return { state: "unavailable", reason: (error as Error).message, authenticated: false };
  }
},
```

- [ ] **Step 5: Add a GHCP probe that performs a bounded ACP initialize**

Reuse the ACP invocation builder with no MCP path, request `initialize`, dispose in `finally`, and map missing CLI/authentication failures to an unavailable snapshot. A successful initialize returns subscription billing and authenticated status.

- [ ] **Step 6: Register the remote OpenAI-compatible engine**

Extract the reusable driver constructor from `lmstudio.ts` while preserving `lmstudioDriver` as its current public export. Add:

```ts
export const openaiRemoteDriver = createOpenAiCompatibleDriver({
  driverKind: "openai-remote",
  displayName: "Remote OpenAI-compatible",
  defaultUrl: "",
});
```

Register it in `server/src/index.ts`. Its `decodeConfig` consumes `{ url, apiKey }` from `config.engines.openaiCompat`; when URL is empty its probe returns unavailable with reason `Remote endpoint is not configured`. Add a driver test proving the API key is sent as a Bearer header to `/models` and chat completions but is absent from errors.

- [ ] **Step 7: Run driver and registry tests**

Run: `pnpm exec vitest run server/src/harness/registry.test.ts server/src/drivers/lmstudio.test.ts server/src/drivers/ghcp.test.ts`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add shared/src/contracts.ts server/src/drivers/lmstudio.ts server/src/drivers/lmstudio.test.ts server/src/drivers/openai-remote.ts server/src/drivers/ghcp.ts server/src/harness/registry.ts server/src/harness/registry.test.ts server/src/index.ts
git commit -m "feat: describe and reload provider engines"
```

---

### Task 5: Expose Engine and Configuration APIs

**Files:**
- Modify: `server/src/app.ts`
- Modify: `server/src/app.test.ts`
- Modify: `server/src/index.ts`
- Modify: `web/vite.config.ts`

**Interfaces:**
- Adds `config: ConfigStore` to `AppDeps`.
- Produces: `GET /engines`, `GET /engines/:engine/models`, `GET /config`, and partial `PUT /config`.
- `PUT /config` returns `PublicConfig` and reloads only changed engine kinds after persistence succeeds.

- [ ] **Step 1: Write failing route tests**

Cover descriptor shape, live model refresh, secret redaction, and hot reload:

```ts
const response = await app.inject({ method: "PUT", url: "/config", payload: {
  engines: { openaiCompat: { url: "https://models.example/v1", apiKey: "secret" } },
}});
expect(response.statusCode).toBe(200);
expect(response.body).not.toContain("secret");
expect(response.json().openaiCompat.apiKeyConfigured).toBe(true);
expect(reloadEngines).toHaveBeenCalledWith(new Set(["openai-remote"]));
```

Verify unknown engine model refresh returns 404 and malformed updates return 400 without changing the file.

- [ ] **Step 2: Run route tests and confirm endpoints are absent**

Run: `pnpm exec vitest run server/src/app.test.ts`

Expected: FAIL with 404 responses.

- [ ] **Step 3: Implement routes and wire the config repository**

```ts
app.get("/engines", async () => registry.describeEngines());

app.get<{ Params: { engine: string } }>("/engines/:engine/models", async (req, reply) => {
  try {
    return await registry.refreshModels(req.params.engine);
  } catch (error) {
    if ((error as Error).message.startsWith("unknown engine")) return reply.code(404).send({ error: "engine not found" });
    throw error;
  }
});

app.get("/config", async () => config.publicView());
```

For `PUT /config`, compare old and next engine config values, map `lmstudio` changes to `lmstudio` and remote changes to `openai-remote`, then await `registry.reloadEngines(changed)`.

Instantiate `ConfigStore` in `server/src/index.ts`, pass its `read()` values through `Registry.configFor`, and pass it to `buildApp`. Add `/engines` and `/config` to the Vite development proxy.

- [ ] **Step 4: Run focused tests and typecheck**

Run: `pnpm exec vitest run server/src/app.test.ts server/src/config-store.test.ts server/src/harness/registry.test.ts && pnpm typecheck`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/app.ts server/src/app.test.ts server/src/index.ts web/vite.config.ts
git commit -m "feat: expose provider settings APIs"
```

---

### Task 6: Persist and Mutate Bot Presentation Fields

**Files:**
- Modify: `server/src/store.ts`
- Modify: `server/src/store.test.ts`
- Modify: `server/src/app.ts`
- Modify: `server/src/app.test.ts`
- Modify: `web/src/api.ts`

**Interfaces:**
- Adds optional `pinned`, `unread`, and `hidden` booleans to server and web `Bot`.
- Adds `Store.deleteBot(id): boolean`.
- Produces: `PATCH /bots/:id`, `DELETE /bots/:id`, and `POST /bots/:id/duplicate`.
- Produces web calls `patchBot`, `deleteBot`, and `duplicateBot`.

- [ ] **Step 1: Write failing migration and store tests**

Open a database with the old table, reopen through `openStore`, and verify absent columns migrate to false without data loss. Then test update and deletion:

```ts
const updated = store.updateBot(bot.id, { pinned: true, unread: true });
expect(updated).toMatchObject({ pinned: true, unread: true, hidden: false });
expect(store.deleteBot(bot.id)).toBe(true);
expect(store.getBot(bot.id)).toBeUndefined();
```

- [ ] **Step 2: Run store tests and confirm columns/method are missing**

Run: `pnpm exec vitest run server/src/store.test.ts`

Expected: FAIL.

- [ ] **Step 3: Add additive SQLite migration and store methods**

After `CREATE TABLE IF NOT EXISTS`, inspect `PRAGMA table_info(bots)` and add missing integer columns with default 0. Map integers to booleans in `rowToBot` and include all fields in insert/update statements.

```ts
deleteBot(id) {
  return db.prepare("DELETE FROM bots WHERE id = ?").run(id).changes > 0;
},
```

- [ ] **Step 4: Write failing endpoint tests**

Verify partial patching, 404s, deletion, and duplication. Duplication must copy engine/model/system but reset `pinned`, `unread`, and `hidden` and name the result `${source.name} copy`.

- [ ] **Step 5: Implement bot routes with an allowlisted patch**

```ts
const patch = {
  ...(typeof body.name === "string" ? { name: body.name } : {}),
  ...(typeof body.model === "string" || body.model === null ? { model: body.model ?? undefined } : {}),
  ...(typeof body.system === "string" || body.system === null ? { system: body.system ?? undefined } : {}),
  ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
  ...(typeof body.unread === "boolean" ? { unread: body.unread } : {}),
  ...(typeof body.hidden === "boolean" ? { hidden: body.hidden } : {}),
};
```

Do not allow `engine`, `id`, or `createdAt` through `PATCH`. Return 404 before mutation when the source bot is absent.

- [ ] **Step 6: Add typed web API methods**

```ts
export type BotPatch = Partial<Pick<Bot, "name" | "model" | "system" | "pinned" | "unread" | "hidden">>;
export const patchBot = (id: string, patch: BotPatch) => requestBot(`/bots/${encodeURIComponent(id)}`, "PATCH", patch);
export const deleteBot = (id: string) => request<{ ok: true }>(`/bots/${encodeURIComponent(id)}`, "DELETE");
export const duplicateBot = (id: string) => requestBot(`/bots/${encodeURIComponent(id)}/duplicate`, "POST");
```

- [ ] **Step 7: Run tests, typecheck, and commit**

Run: `pnpm exec vitest run server/src/store.test.ts server/src/app.test.ts && pnpm typecheck`

Expected: PASS.

```bash
git add server/src/store.ts server/src/store.test.ts server/src/app.ts server/src/app.test.ts web/src/api.ts
git commit -m "feat: manage bot presentation settings"
```

---

### Task 7: Correct GHCP ACP Invocation and Add Prompt Fallback

**Files:**
- Modify: `server/src/drivers/ghcp.ts`
- Modify: `server/src/drivers/ghcp.test.ts`
- Modify: `server/src/testing/fake-copilot.ts`

**Interfaces:**
- ACP invocation uses `--acp`, optional `--model <id>`, and `--additional-mcp-config @<path>`.
- Produces: bounded fallback invocation `copilot -p <prompt> --allow-all-tools` after ACP initialize failure/timeout.
- Fallback emits one `assistant_text` item and terminal `turn.completed`; missing CLI or authentication emits `runtime.error` with `setup: true`.

- [ ] **Step 1: Extend the fake CLI with argv capture and failure modes**

Change `fakeCopilotCommand` to accept options and an argv output path:

```ts
export interface FakeCopilotOptions {
  initialize?: "ok" | "fail" | "timeout";
  fallbackText?: string;
  argvPath?: string;
}

export function fakeCopilotCommand(options: FakeCopilotOptions = {}): string;
```

The generated script must recognize ACP mode only when `--acp` is present, strip `@` before reading the MCP file, append each invocation's argv as JSON to `argvPath`, and print `fallbackText` for `-p` mode.

- [ ] **Step 2: Write failing argv/model/fallback tests**

```ts
await instance.adapter.sendTurn({ threadId: "g1", text: "hello", model: "gpt-5.1" });
await completed;
expect(invocations[0]).toEqual(expect.arrayContaining(["--acp", "--model", "gpt-5.1"]));
expect(invocations[0].find((value) => value.startsWith("@"))).toBeDefined();
```

For initialize failure, assert a second invocation includes `-p`, the prompt, and `--allow-all-tools`; assert the event sequence contains one completed assistant item and `turn.completed { ok: true }`. Add a missing-command test that expects `runtime.error { setup: true }`.

- [ ] **Step 3: Run GHCP tests and confirm invocation failures**

Run: `pnpm exec vitest run server/src/drivers/ghcp.test.ts`

Expected: FAIL because the driver uses `--stdio`, bare MCP paths, no model flag, and no fallback.

- [ ] **Step 4: Build ACP and fallback invocations explicitly**

```ts
const ACP_ARGS = ["--acp"];

const acpInvocation = (turn: SendTurnInput, mcpConfigPath: string | null) => [
  ...ACP_ARGS,
  ...(turn.model ? ["--model", turn.model] : []),
  ...(mcpConfigPath ? ["--additional-mcp-config", `@${mcpConfigPath}`] : []),
  ...(config.extraMcpConfigPath ? ["--additional-mcp-config", `@${config.extraMcpConfigPath}`] : []),
];
```

Create a `runPromptFallback(turn): Promise<string>` using `spawn` without a shell, collecting bounded stdout/stderr and rejecting on nonzero exit. Include the system prompt exactly once in the `-p` text.

- [ ] **Step 5: Classify setup failures and emit canonical fallback events**

Attempt fallback only when initialize/session setup fails, not after a prompt has begun streaming. Map `ENOENT`, credential/auth text, and inactive subscription errors to `setup: true`. On successful fallback:

```ts
emit({ ...base(threadId, turnId), type: "item.completed", itemType: "assistant_text", text });
emit({ ...base(threadId, turnId), type: "turn.completed", ok: true });
```

- [ ] **Step 6: Run GHCP tests and typecheck**

Run: `pnpm exec vitest run server/src/drivers/ghcp.test.ts && pnpm typecheck`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/drivers/ghcp.ts server/src/drivers/ghcp.test.ts server/src/testing/fake-copilot.ts
git commit -m "fix: use real copilot ACP transport"
```

---

### Task 8: Make Electron Own the Main Window and Tray Lifecycle

**Files:**
- Create: `supervisor/src/window-lifecycle.ts`
- Create: `supervisor/src/window-lifecycle.test.ts`
- Modify: `supervisor/src/main.ts`
- Modify: `supervisor/build.mjs`

**Interfaces:**
- Produces: `WindowLifecycle` with `state`, `show()`, `handleClose(event)`, and `beginQuit()`.
- Main `BrowserWindow` loads `http://127.0.0.1:8799`, starts visible, and survives close by hiding.
- Tray **Open**, Electron `activate`, and `second-instance` call the same `show()` operation.

- [ ] **Step 1: Write failing pure lifecycle tests**

```ts
const window = { show: vi.fn(), focus: vi.fn(), restore: vi.fn(), hide: vi.fn(), isMinimized: () => false };
const lifecycle = createWindowLifecycle(window);
const event = { preventDefault: vi.fn() };

lifecycle.handleClose(event);
expect(event.preventDefault).toHaveBeenCalled();
expect(window.hide).toHaveBeenCalled();
expect(lifecycle.state).toBe("hidden");

lifecycle.beginQuit();
lifecycle.handleClose(event);
expect(event.preventDefault).toHaveBeenCalledTimes(1);
expect(lifecycle.state).toBe("quitting");
```

Also verify `show()` restores minimized windows before showing/focusing.

- [ ] **Step 2: Run lifecycle tests and confirm module is absent**

Run: `pnpm exec vitest run supervisor/src/window-lifecycle.test.ts`

Expected: FAIL because `window-lifecycle.ts` does not exist.

- [ ] **Step 3: Implement the lifecycle state machine**

```ts
export type SupervisorState = "starting" | "ready" | "hidden" | "quitting";

export function createWindowLifecycle(window: WindowPort): WindowLifecycle {
  let state: SupervisorState = "starting";
  return {
    get state() { return state; },
    markReady() { state = "ready"; },
    show() {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      state = "ready";
    },
    handleClose(event) {
      if (state === "quitting") return;
      event.preventDefault();
      window.hide();
      state = "hidden";
    },
    beginQuit() { state = "quitting"; },
  };
}
```

- [ ] **Step 4: Replace browser Open with one main Electron window**

After `harness.start()`, create a main `BrowserWindow` with a minimum 900x600 size, dark background, hidden Windows title bar overlay, `contextIsolation: true`, and no Node integration. Load `APP_URL`, await `did-finish-load`, mark ready, then show/focus.

Use `webContents.setWindowOpenHandler` and `will-navigate` to open external HTTP(S) URLs through `shell.openExternal` while keeping `APP_URL` in the Electron window. Add an Electron-native `context-menu` handler for editable fields and links with spelling suggestions, undo/redo, cut/copy/paste, paste-and-match-style, and select-all roles.

- [ ] **Step 5: Wire single instance, activation, tray Open, and Exit**

Register `second-instance` before readiness and call `lifecycle?.show()`. Tray **Open** and `app.on("activate")` do the same. At the start of `onExit`, call `lifecycle.beginQuit()` before creating the shutdown progress window.

- [ ] **Step 6: Run lifecycle/shutdown tests and build**

Run: `pnpm exec vitest run supervisor/src/window-lifecycle.test.ts supervisor/src/shutdown.test.ts supervisor/src/harness-process.test.ts && pnpm --filter @localfleet/supervisor build`

Expected: PASS and `supervisor/dist/main.js` builds.

- [ ] **Step 7: Commit**

```bash
git add supervisor/src/window-lifecycle.ts supervisor/src/window-lifecycle.test.ts supervisor/src/main.ts supervisor/build.mjs
git commit -m "feat: run LocalFleet as a tray desktop app"
```

---

### Task 9: Detach Setup Only After Renderer Readiness

**Files:**
- Create: `scripts/start-localfleet.mjs`
- Create: `supervisor/src/start-localfleet.test.ts`
- Modify: `scripts/setup.ps1`
- Modify: `scripts/setup.sh`
- Modify: `server/src/scripts.test.ts`
- Modify: `supervisor/src/main.ts`
- Modify: `package.json`

**Interfaces:**
- Produces one launcher command in `scripts/start-localfleet.mjs` that starts the detached supervisor, monitors readiness while retaining its child handle, and exits only on readiness or failure.
- Readiness file: `${LOCALFLEET_DATA_DIR ?? ~/.localfleet}/supervisor-ready.json` containing `{ pid, port, readyAt }`, written only after harness health and renderer `did-finish-load`.
- Produces root script `start:detached` used by both setup scripts.

- [ ] **Step 1: Write failing launcher state tests**

Test exported pure helpers without spawning Electron:

```ts
expect(parseReadyFile(JSON.stringify({ pid: 42, port: 8799, readyAt: "now" }), 42)).toEqual({
  pid: 42,
  port: 8799,
  readyAt: "now",
});
expect(parseReadyFile("not json", 42)).toBeNull();
expect(parseReadyFile(JSON.stringify({ pid: 41, port: 8799, readyAt: "now" }), 42)).toBeNull();
```

Cover timeout cleanup through injected `spawn`, `killTree`, `readReady`, and clock functions; assert failure returns nonzero and kills the exact spawned PID.

- [ ] **Step 2: Run launcher and script tests and confirm missing behavior**

Run: `pnpm exec vitest run supervisor/src/start-localfleet.test.ts server/src/scripts.test.ts`

Expected: FAIL because there is no readiness launcher and setup ends with foreground `pnpm start`.

- [ ] **Step 3: Write renderer readiness atomically from Electron**

Delete a stale readiness file before harness startup. After the main window finishes loading, write a temporary file and rename it:

```ts
writeFileSync(tempPath, JSON.stringify({
  pid: process.pid,
  port: HARNESS_PORT,
  readyAt: new Date().toISOString(),
}));
renameSync(tempPath, readyPath);
```

Remove the file during graceful Exit when it still belongs to the current PID.

- [ ] **Step 4: Implement a detached child with a foreground readiness monitor**

The launcher starts `pnpm --filter @localfleet/supervisor start` detached with ignored stdio and writes stdout/stderr to `~/.localfleet/logs/supervisor.log`. A separate foreground monitor polls the readiness file and child liveness for at most 45 seconds. On success it calls `child.unref()` and exits 0. On child exit or timeout it prints the tail of the log, kills the partial process tree, and exits nonzero.

Use `taskkill /PID <pid> /T /F` on Windows and a detached process group signal on POSIX. Detect an existing ready PID first; invoke the normal Electron command so the single-instance event focuses the existing window, then return success.

- [ ] **Step 5: Update setup scripts and preserve readable PowerShell failures**

Replace final `pnpm start` with `pnpm start:detached`. Wrap `setup.ps1` in `try/catch`; print the exception and pause unless `LOCALFLEET_NONINTERACTIVE=1` was set by automation:

```powershell
if ($env:LOCALFLEET_NONINTERACTIVE -ne "1") {
  Read-Host "LocalFleet failed to start. Press Enter to close"
}
exit 1
```

This keeps a standalone failure window readable and requires Enter in an existing interactive PowerShell session. `setup.sh` prints the same log-tail error and exits nonzero; it must not attempt to control the parent terminal window. Script tests set `LOCALFLEET_NONINTERACTIVE=1` so failures cannot block automation.

- [ ] **Step 6: Strengthen static setup tests**

Assert both scripts contain `start:detached`, no longer end in `pnpm start`, and still perform Node, pnpm, Docker, web build, and image build checks.

- [ ] **Step 7: Run tests and build**

Run: `pnpm exec vitest run supervisor/src/start-localfleet.test.ts server/src/scripts.test.ts supervisor/src/window-lifecycle.test.ts && pnpm --filter @localfleet/supervisor build`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add scripts/start-localfleet.mjs supervisor/src/start-localfleet.test.ts scripts/setup.ps1 scripts/setup.sh server/src/scripts.test.ts supervisor/src/main.ts package.json
git commit -m "feat: detach LocalFleet after startup readiness"
```

---

### Task 10: Build Settings and Provider Onboarding

**Files:**
- Modify: `web/src/api.ts`
- Modify: `web/src/store.ts`
- Create: `web/src/components/Settings.tsx`
- Create: `web/src/components/Settings.test.tsx`
- Create: `web/src/components/OnboardingSplash.tsx`
- Create: `web/src/components/OnboardingSplash.test.tsx`
- Modify: `web/src/App.tsx`

**Interfaces:**
- Produces web types `EngineDescription`, `PublicConfig`, and `ConfigPatch` matching server JSON.
- Produces API calls `listEngines`, `refreshModels`, `getConfig`, and `putConfig`.
- Adds store actions `loadSetup()`, `saveConfig(patch)`, `openSettings(section?)`, and `dismissOnboarding()`.
- Persists onboarding key `localfleet.onboardingDismissed`.

- [ ] **Step 1: Add typed API functions**

```ts
export async function listEngines(): Promise<EngineDescription[]> {
  return json<EngineDescription[]>(await fetch("/engines"));
}

export async function putConfig(patch: ConfigPatch): Promise<PublicConfig> {
  return json<PublicConfig>(await fetch("/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }));
}
```

- [ ] **Step 2: Write failing Settings tests**

Render with injected API functions and assert LM Studio URL, detected badge, live model select, remote API-key configured state, GHCP version/authentication/install/docs actions, and provider defaults. Submit a remote API key and assert the API receives it while the input is cleared after success.

```tsx
expect(screen.getByRole("combobox", { name: /LM Studio default model/i })).toBeInTheDocument();
expect(screen.getByText(/configured/i)).toBeInTheDocument();
await user.click(screen.getByRole("button", { name: /save settings/i }));
expect(api.putConfig).toHaveBeenCalledWith(expect.objectContaining({
  engines: { openaiCompat: expect.objectContaining({ apiKey: "new-secret" }) },
}));
```

- [ ] **Step 3: Implement Settings as a modal with provider sections**

Use text inputs only for endpoint URLs, API key, and system prompt; use `<select>` for every available model/default choice. Install and sign-in actions copy the platform command and show a transient “Copied” state; docs links rely on Electron external-link routing. Save through one partial `PUT /config`, reload setup data, and keep the modal open with an inline error on failure.

- [ ] **Step 4: Run Settings tests**

Run: `pnpm exec vitest run --project web web/src/components/Settings.test.tsx`

Expected: PASS.

- [ ] **Step 5: Write failing onboarding tests**

Cover first run, no-provider override, ready-provider nonblocking behavior, dismissal persistence, install/docs actions, and Configure opening the matching Settings section.

- [ ] **Step 6: Implement the splash and setup store actions**

```ts
const shouldShowOnboarding =
  !localStorage.getItem("localfleet.onboardingDismissed") ||
  engines.every((engine) => engine.state === "unavailable");
```

When at least one provider is available, dismissal hides the splash. When none is available, the splash remains reachable and reappears on reload regardless of the dismissed flag. Add the sidebar footer gear and Settings “Provider setup” action that reopens onboarding.

- [ ] **Step 7: Run web tests, typecheck, and commit**

Run: `pnpm exec vitest run --project web web/src/components/Settings.test.tsx web/src/components/OnboardingSplash.test.tsx web/src/store.test.ts && pnpm typecheck`

Expected: PASS.

```bash
git add web/src/api.ts web/src/store.ts web/src/components/Settings.tsx web/src/components/Settings.test.tsx web/src/components/OnboardingSplash.tsx web/src/components/OnboardingSplash.test.tsx web/src/App.tsx
git commit -m "feat: add provider settings and onboarding"
```

---

### Task 11: Add the Accessible Bot Context Menu and Edit Flow

**Files:**
- Modify: `web/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `web/src/components/BotContextMenu.tsx`
- Create: `web/src/components/BotContextMenu.test.tsx`
- Create: `web/src/components/BotEditor.tsx`
- Create: `web/src/components/BotEditor.test.tsx`
- Modify: `web/src/components/Sidebar.tsx`
- Modify: `web/src/store.ts`

**Interfaces:**
- Produces: `BotMenuState = { botId: string; x: number; y: number } | null`.
- Produces: viewport clamp helper `positionMenu(x, y, menuWidth, menuHeight, viewport): { left, top }`.
- Store actions update API first, then replace/remove/append the returned bot without refetching the whole list.

- [ ] **Step 1: Install the icon dependency**

Run: `pnpm --filter @localfleet/web add lucide-react`

Expected: `web/package.json` and `pnpm-lock.yaml` update.

- [ ] **Step 2: Write failing menu positioning, dismissal, and action tests**

```ts
expect(positionMenu(990, 790, 228, 360, { width: 1000, height: 800 })).toEqual({
  left: 764,
  top: 432,
});
```

Render the menu and verify Escape, outside pointer down, and window blur close it. Verify Pin, Mark unread, Duplicate, Edit, Rename, and Delete call the correct action. Require confirmation before Delete.

- [ ] **Step 3: Run menu tests and confirm components are absent**

Run: `pnpm exec vitest run --project web web/src/components/BotContextMenu.test.tsx web/src/components/BotEditor.test.tsx`

Expected: FAIL because the components do not exist.

- [ ] **Step 4: Implement icon-led menu semantics**

Use Lucide icons, `role="menu"`, `role="menuitem"`, visible focus, separators, destructive Delete styling, and no nested cards. Clamp to an 8px viewport margin. Close after successful actions; keep the menu/editor visible with an inline error if an API action fails.

- [ ] **Step 5: Implement the bot editor**

The editor includes name, model `<select>` populated from the bot engine descriptor, and system prompt `<textarea>`. Rename focuses the name field; Edit shows all fields. Save calls `patchBot` once with only changed values.

- [ ] **Step 6: Wire mouse and keyboard opening in Sidebar**

```tsx
onContextMenu={(event) => {
  event.preventDefault();
  openMenu({ botId: bot.id, x: event.clientX, y: event.clientY });
}}
onKeyDown={(event) => {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  openMenu({ botId: bot.id, x: rect.left + 24, y: rect.top + 24 });
}}
```

Sort visible bots with pinned first while retaining creation order within each section. Show the unread dot from persisted `bot.unread`, not from transient streaming state.

- [ ] **Step 7: Run component tests and typecheck**

Run: `pnpm exec vitest run --project web web/src/components/BotContextMenu.test.tsx web/src/components/BotEditor.test.tsx web/src/store.test.ts && pnpm typecheck`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add web/src/components/BotContextMenu.tsx web/src/components/BotContextMenu.test.tsx web/src/components/BotEditor.tsx web/src/components/BotEditor.test.tsx web/src/components/Sidebar.tsx web/src/store.ts web/package.json pnpm-lock.yaml
git commit -m "feat: add bot management context menu"
```

---

### Task 12: Adapt Current OpenMausBot Visual and Motion Behavior

**Files:**
- Create: `web/src/components/BotAvatar.tsx`
- Create: `web/src/components/BotAvatar.test.tsx`
- Create: `web/src/components/RightRail.tsx`
- Create: `web/src/components/RightRail.test.tsx`
- Modify: `web/src/components/Sidebar.tsx`
- Modify: `web/src/components/Thread.tsx`
- Modify: `web/src/components/Composer.tsx`
- Modify: `web/src/components/ComputerPanel.tsx`
- Modify: `web/src/components/PermissionCard.tsx`
- Modify: `web/src/components/Routines.tsx`
- Modify: `web/src/components/Settings.tsx`
- Modify: `web/src/components/OnboardingSplash.tsx`
- Modify: `web/src/App.tsx`
- Modify: `web/src/theme.css`
- Modify: `web/index.html`
- Create: `web/public/favicon.svg`
- Create: `web/public/favicon.png`
- Modify: `third_party/NOTICE`

**Interfaces:**
- Produces: `BotVisualState = "idle" | "switching" | "thinking" | "working" | "success" | "error" | "unread"`.
- Produces: `deriveBotVisualState(events, isActive, isUnread): BotVisualState`.
- `RightRail` owns stable `computer | routines` tabs and renders one panel at a time.
- Consumes `lucide-react` installed by Task 11; use CSS/SVG for adapted avatar motion rather than adding a second animation runtime.

- [ ] **Step 1: Write failing avatar-state mapping tests**

```ts
expect(deriveBotVisualState([turnStarted], true, false)).toBe("thinking");
expect(deriveBotVisualState([turnStarted, toolStarted], true, false)).toBe("working");
expect(deriveBotVisualState([turnStarted, completedOk], true, false)).toBe("success");
expect(deriveBotVisualState([runtimeError], true, false)).toBe("error");
expect(deriveBotVisualState([], false, true)).toBe("unread");
expect(deriveBotVisualState([], true, false)).toBe("idle");
```

Also render each state and assert one stable-size avatar root with a state data attribute and accessible bot-name label.

- [ ] **Step 2: Implement the adapted animated avatar**

Use the current `.research/OpenMausBot` avatar/motion implementation as reference, trimming it to the seven LocalFleet states. Keep the SVG view box and rendered dimensions stable. Add the Apache adaptation header to the component and list avatar/motion code in `third_party/NOTICE`.

- [ ] **Step 3: Write failing right-rail and composer behavior tests**

Verify tabs switch between a mounted computer panel and routines panel without changing rail dimensions. Add a composer test that typing multiple lines adjusts textarea height up to the CSS maximum and send remains disabled with whitespace-only text.

- [ ] **Step 4: Implement the three-pane responsive shell**

Use stable grid tracks for sidebar, chat, and right rail. At the narrow breakpoint, expose icon buttons to open sidebar and right rail as drawers. Keep the bot identity and avatar in a sticky 60px chat header compatible with Electron's Windows title-bar overlay. Do not put page sections inside cards.

- [ ] **Step 5: Replace bare controls and prompts with complete UI controls**

Use Lucide icons for new bot, settings, send, panel tabs, pin, unread, duplicate, edit, and delete. Add tooltips/accessible names to icon-only controls. Make Composer auto-grow from one line to 160px and preserve Enter-to-send/Shift+Enter newline behavior. Restyle permission cards and activity rows without changing their API behavior.

- [ ] **Step 6: Implement the motion token layer and reduced-motion fallback**

Define named durations/easings and keyframes for panel entry, pop-in, message entry, caret, thinking shimmer, and avatar reactions in `theme.css`. Apply motion only to state changes. Include:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    scroll-behavior: auto !important;
  }

  .motion-panel,
  .motion-pop,
  .motion-message,
  .thinking-shimmer,
  .bot-avatar__motion {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
}
```

Preserve visible status text, tool chips, and progress indicators when animation is disabled.

- [ ] **Step 7: Add brand favicon assets**

Create the SVG from the tray mark and generate a 32x32 PNG counterpart. Link both in `web/index.html`:

```html
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="icon" type="image/png" href="/favicon.png" />
```

- [ ] **Step 8: Run web tests, build, and typecheck**

Run: `pnpm exec vitest run --project web && pnpm build:web && pnpm typecheck`

Expected: all web tests pass, the Vite bundle builds into `supervisor/web-dist`, and TypeScript reports no errors.

- [ ] **Step 9: Perform Playwright visual verification**

Start `pnpm dev:server` and `pnpm dev:web`, then inspect desktop 1440x900, compact desktop 1024x768, and mobile 390x844. Capture screenshots for chat, Settings, onboarding, bot context menu near the bottom-right edge, and both right-rail tabs. Verify no text overlap, clipped menus, blank avatars, layout shift, or inaccessible drawer controls. Emulate reduced motion and verify state remains legible.

- [ ] **Step 10: Commit**

```bash
git add web/src web/index.html web/public/favicon.svg web/public/favicon.png third_party/NOTICE
git commit -m "feat: add OpenMausBot interaction parity"
```

---

### Task 13: Run Integrated Runtime and Desktop Smoke Tests

**Files:**
- Modify only when a focused failure identifies a defect in a task-owned file.

**Interfaces:**
- Consumes every prior task; produces no new public API.

- [ ] **Step 1: Run the complete automated suite**

Run: `pnpm test`

Expected: all node and web Vitest projects pass.

- [ ] **Step 2: Run complete static validation**

Run: `pnpm typecheck && pnpm build:web && pnpm --filter @localfleet/supervisor build`

Expected: all commands exit 0.

- [ ] **Step 3: Smoke the real GitHub Copilot CLI**

With an authenticated `copilot` CLI available, create a GHCP bot with an explicit model, send one prompt, and verify streamed assistant text appears. Start its computer, send a tool-using prompt, and verify the process invocation accepts the `@`-prefixed MCP config. Temporarily use a command that rejects ACP initialize and verify one non-streaming fallback reply; use a missing command and verify the UI shows an actionable setup error.

- [ ] **Step 4: Smoke persistence and bot management**

Send messages with LM Studio and GHCP, refresh/relaunch, and verify the active bot and both user/assistant history return without duplicates. Use the context menu to edit, rename, duplicate, pin, mark unread, and delete bots. Verify pinned sorting and unread dots survive relaunch.

- [ ] **Step 5: Smoke desktop lifecycle**

Run `scripts/setup.ps1` from a fresh standalone PowerShell window. Verify LocalFleet opens one Electron window plus one tray icon and the launcher closes only after the UI is usable. Close the Electron window and verify it hides while routines/harness continue. Use tray **Open** and a second launch to restore/focus the same live window without losing chat state. Verify external docs links open in the default browser. Use tray **Exit** and verify ordered shutdown progress and process termination.

- [ ] **Step 6: Smoke startup failure behavior**

Force harness startup failure with the configured port occupied by a non-LocalFleet process. Verify the setup launcher prints the relevant log tail, kills its partial child tree, exits nonzero, and leaves a standalone PowerShell failure window readable. Remove the conflict and verify the next launch succeeds without stale readiness state.

- [ ] **Step 7: Review attribution and working tree**

Run: `git diff --check && git status --short`

Expected: no whitespace errors; only intentional source, test, asset, generated lockfile, and built web-bundle changes are present.
