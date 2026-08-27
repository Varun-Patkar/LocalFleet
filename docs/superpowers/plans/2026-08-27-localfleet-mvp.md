# LocalFleet MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the LocalFleet MVP — a local-first chat app where each bot is a real agent (LM Studio or GitHub Copilot) with its own full-desktop Linux VM on a shared filesystem, plus basic routines, all run in the background from a system tray.

**Architecture:** Three loopback processes — a React/Vite SPA (opened in the default browser), a Node "harness" server (HTTP commands + one SSE event stream that owns all agent processes and normalizes them into canonical `RuntimeEvent`s), and an Electron supervisor (tray, background, graceful shutdown). Bots get a per-bot Docker desktop container bind-mounting one shared host volume; the agent's "hands" are the `cua-driver` MCP inside the container.

**Tech Stack:** TypeScript, pnpm workspaces, Node 24+, Fastify (HTTP+SSE), better-sqlite3, Vitest, React 18 + Vite, Electron, Docker Desktop/WSL2, `trycua/xfce-cua` base image, GitHub Copilot CLI (ACP), LM Studio (OpenAI-compatible).

**Spec:** `docs/superpowers/specs/2026-08-27-localfleet-mvp-design.md` (deferred scope in `docs/superpowers/specs/localfleet-mvp-deferred.md`)

## Global Constraints

- Node.js **>= 24**; package manager **pnpm** (workspaces).
- Language: **TypeScript strict**; ESM (`"type": "module"`), `.ts` imports resolved by the bundler/tsx.
- All servers bind **127.0.0.1 only**. Harness port default **8799**; Vite dev **5199**; LM Studio default **http://127.0.0.1:1234/v1**.
- Secrets are **write-only**: the UI only ever receives `configured: boolean`, never secret values.
- Data dir default **`~/.localfleet`** (`LOCALFLEET_DATA_DIR` overrides): `config.json`, `store.sqlite`, `threads/<id>.ndjson`, `fleet-workspace/`.
- Canonical runtime events are the only cross-boundary event shape (see Task 2). Drivers never leak native shapes except via `raw`.
- **No Composio, no cloud computers, no packaging/signing** — excluded.
- Attribution: any module adapted from OpenMausBot (Apache-2.0) keeps a header comment and an entry in `third_party/NOTICE`.
- TDD: every task is red → green → commit. Test runner: `pnpm test` (Vitest).
- Commit style: Conventional Commits (`feat:`, `test:`, `chore:` …).

---

## File Structure (decomposition)

```
localfleet/
  package.json                 # workspace root, scripts
  pnpm-workspace.yaml
  tsconfig.base.json
  vitest.config.ts
  third_party/NOTICE
  shared/
    src/events.ts              # canonical RuntimeEvent + ids (Task 2)
    src/contracts.ts           # ProviderDriver/Adapter SPI (Task 2)
    package.json
  server/
    package.json
    src/config.ts              # data dir, ports, env (Task 3)
    src/store.ts               # sqlite + ndjson transcripts (Task 4)
    src/harness/bus.ts         # fan-in event bus (Task 5)
    src/harness/registry.ts    # configs -> live instances (Task 6)
    src/drivers/fake.ts        # test double driver (Task 6)
    src/drivers/lmstudio.ts    # OpenAI-compatible (Task 8)
    src/drivers/ghcp.ts        # Copilot CLI over ACP (Task 12)
    src/container/manager.ts   # desktop VM lifecycle (Task 14)
    src/container/computer-mcp.ts # cua-driver MCP injection (Task 16)
    src/routines/scheduler.ts  # basic routines (Task 18)
    src/index.ts               # Fastify HTTP + SSE (Task 7)
    src/testing/*              # fake CLIs & endpoints
  web/
    package.json
    index.html
    src/main.tsx               # (Task 9)
    src/store.ts               # reducer + SSE client (Task 9)
    src/api.ts                 # typed HTTP client (Task 9)
    src/components/*           # Sidebar, Thread, Composer, PermissionCard, ComputerPanel (Tasks 10-11, 17)
  supervisor/
    package.json
    src/main.ts                # Electron tray + lifecycle (Task 19)
    src/shutdown.ts            # ordered cleanup + progress (Task 20)
    shutdown.html
  docker/
    Dockerfile                 # localfleet/xfce-desktop (Task 13)
  scripts/
    setup.ps1                  # Windows (Task 21)
    setup.sh                   # macOS/Linux (Task 21)
  docs/superpowers/plans/      # this plan
```

---

## Task 1: Monorepo scaffold + test harness

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `third_party/NOTICE`, `shared/package.json`, `shared/src/sanity.test.ts`

**Interfaces:**
- Produces: a working `pnpm test` that runs Vitest across workspaces.

- [ ] **Step 1: Write the failing test**

`shared/src/sanity.test.ts`:
```ts
import { test, expect } from "vitest";
test("workspace test runner works", () => {
  expect(1 + 1).toBe(2);
});
```

- [ ] **Step 2: Create workspace config**

`pnpm-workspace.yaml`:
```yaml
packages:
  - shared
  - server
  - web
  - supervisor
```

Root `package.json`:
```json
{
  "name": "localfleet",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -b",
    "dev:server": "pnpm --filter @localfleet/server dev",
    "dev:web": "pnpm --filter @localfleet/web dev",
    "start": "pnpm --filter @localfleet/supervisor start"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^2.1.0",
    "tsx": "^4.19.0"
  }
}
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true,
    "composite": true,
    "verbatimModuleSyntax": true
  }
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { environment: "node", include: ["**/src/**/*.test.ts"] },
});
```

`shared/package.json`:
```json
{
  "name": "@localfleet/shared",
  "version": "0.0.0",
  "type": "module",
  "main": "src/index.ts",
  "exports": { ".": "./src/index.ts", "./events": "./src/events.ts", "./contracts": "./src/contracts.ts" }
}
```

`third_party/NOTICE`:
```
LocalFleet includes code adapted from OpenMausBot (https://github.com/milind-soni/OpenMausBot),
licensed under the Apache License 2.0. Adapted modules: driver contracts, the OpenAI-compatible
and ACP driver patterns, and the container-computer lifecycle. See file headers for details.
```

- [ ] **Step 3: Install and run**

Run: `pnpm install && pnpm test`
Expected: PASS (1 test).

- [ ] **Step 4: Commit**

```bash
git init
git add -A
git commit -m "chore: scaffold pnpm monorepo with vitest"
```

---

## Task 2: Canonical events + driver SPI (`shared`)

Adapted (trimmed) from OpenMausBot `server/contracts.ts`.

**Files:**
- Create: `shared/src/events.ts`, `shared/src/contracts.ts`, `shared/src/index.ts`, `shared/src/events.test.ts`

**Interfaces:**
- Produces: `RuntimeEvent` union, `newEventId()`, `newId()`; `ProviderDriver`, `ProviderInstance`, `ProviderAdapter`, `SendTurnInput`, `ModelCatalog`, `ProviderSnapshot`, `RuntimeEventListener`.

- [ ] **Step 1: Write the failing test**

`shared/src/events.test.ts`:
```ts
import { test, expect } from "vitest";
import { newEventId, newId, type RuntimeEvent } from "./events.ts";

test("event ids are unique and prefixed", () => {
  expect(newEventId()).not.toBe(newEventId());
  expect(newEventId().startsWith("ev-")).toBe(true);
  expect(newId()).toMatch(/[0-9a-f-]{36}/);
});

test("RuntimeEvent narrows on type", () => {
  const e: RuntimeEvent = {
    eventId: newEventId(), provider: "fake", threadId: "t1",
    createdAt: new Date().toISOString(), type: "content.delta",
    streamKind: "assistant_text", delta: "hi",
  };
  expect(e.type === "content.delta" && e.delta).toBe("hi");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run shared/src/events.test.ts`
Expected: FAIL (cannot find `./events.ts`).

- [ ] **Step 3: Implement events + contracts**

`shared/src/events.ts` — port the `RuntimeEvent` union, `RuntimeEventBase`, `newEventId`, `newId` from spec §4 (the ~12-member union: `session.started/exited`, `turn.started/retrying/completed`, `item.started/updated/completed`, `content.delta`, `request.opened/resolved`, `thread.token-usage.updated`, `runtime.error`). Copy the shapes from `.research/OpenMausBot/server/contracts.ts` (lines defining `RuntimeEventBase`/`RuntimeEvent`) and keep the header attribution comment.

`shared/src/contracts.ts` — port `ProviderDriver`, `ProviderInstance`, `ProviderAdapter`, `SendTurnInput` (trim `integrations` to `computer` + `localComputer` + `agents` only; drop `composio`, `phone`, `dweb`), `ModelCatalog`, `ProviderSnapshot`, `EffortLevel`, `EngineInstall`. Reference `.research/OpenMausBot/server/contracts.ts`.

`shared/src/index.ts`:
```ts
export * from "./events.ts";
export * from "./contracts.ts";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run shared/src/events.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/src
git commit -m "feat(shared): canonical runtime events and driver SPI (adapted from OpenMausBot)"
```

---

## Task 3: Server config (`server`)

**Files:**
- Create: `server/package.json`, `server/tsconfig.json`, `server/src/config.ts`, `server/src/config.test.ts`

**Interfaces:**
- Produces: `DATA_DIR`, `HARNESS_PORT`, `paths(): { config, sqlite, threadsDir, workspaceDir }`, `resolveDataDir(env)`.

- [ ] **Step 1: Write the failing test**

`server/src/config.test.ts`:
```ts
import { test, expect } from "vitest";
import { resolveDataDir, paths } from "./config.ts";

test("data dir honors override", () => {
  expect(resolveDataDir({ LOCALFLEET_DATA_DIR: "/tmp/lf" })).toBe("/tmp/lf");
});
test("paths derive from data dir", () => {
  const p = paths("/tmp/lf");
  expect(p.sqlite.endsWith("store.sqlite")).toBe(true);
  expect(p.threadsDir.endsWith("threads")).toBe(true);
  expect(p.workspaceDir.endsWith("fleet-workspace")).toBe(true);
});
```

- [ ] **Step 2: Add server package**

`server/package.json`:
```json
{
  "name": "@localfleet/server",
  "version": "0.0.0",
  "type": "module",
  "main": "src/index.ts",
  "scripts": { "dev": "tsx watch src/index.ts", "start": "tsx src/index.ts" },
  "dependencies": {
    "@localfleet/shared": "workspace:*",
    "fastify": "^5.0.0",
    "better-sqlite3": "^11.3.0"
  },
  "devDependencies": { "@types/better-sqlite3": "^7.6.0" }
}
```

`server/tsconfig.json`:
```json
{ "extends": "../tsconfig.base.json", "compilerOptions": { "outDir": "dist" }, "include": ["src"] }
```

- [ ] **Step 3: Implement config**

`server/src/config.ts`:
```ts
import { homedir } from "node:os";
import { join } from "node:path";

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALFLEET_DATA_DIR || join(homedir(), ".localfleet");
}
export function paths(dataDir = resolveDataDir()) {
  return {
    dataDir,
    config: join(dataDir, "config.json"),
    sqlite: join(dataDir, "store.sqlite"),
    threadsDir: join(dataDir, "threads"),
    workspaceDir: join(dataDir, "fleet-workspace"),
  };
}
export const DATA_DIR = resolveDataDir();
export const HARNESS_PORT = Number(process.env.LOCALFLEET_PORT || 8799);
```

- [ ] **Step 4: Run tests**

Run: `pnpm install && pnpm vitest run server/src/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "feat(server): data-dir and port config"
```

---

## Task 4: Store — SQLite + NDJSON transcripts

**Files:**
- Create: `server/src/store.ts`, `server/src/store.test.ts`

**Interfaces:**
- Produces: `openStore(dataDir)` → `Store` with:
  - `createBot(input: { name: string; engine: string; model?: string; system?: string }): Bot`
  - `listBots(): Bot[]`, `getBot(id): Bot | undefined`, `updateBot(id, patch): Bot`
  - `appendEvent(threadId, event: RuntimeEvent): void` (writes `threads/<id>.ndjson`)
  - `readThread(threadId): RuntimeEvent[]`
  - `close(): void`
  - `Bot = { id, name, engine, model?, system?, createdAt }`

- [ ] **Step 1: Write the failing test**

`server/src/store.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/src/store.test.ts`
Expected: FAIL (no `./store.ts`).

- [ ] **Step 3: Implement store**

`server/src/store.ts`: use `better-sqlite3` for a `bots` table (`id TEXT PK, name, engine, model, system, createdAt`), `mkdirSync(threadsDir, {recursive:true})`, `appendFileSync(threads/<id>.ndjson, JSON.stringify(event)+"\n")`, `readThread` splits lines and `JSON.parse`. `createBot` uses `newId()` and `new Date().toISOString()`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/store.ts server/src/store.test.ts
git commit -m "feat(server): sqlite bot store and ndjson transcripts"
```

---

## Task 5: Event bus + fake driver

**Files:**
- Create: `server/src/harness/bus.ts`, `server/src/drivers/fake.ts`, `server/src/harness/bus.test.ts`

**Interfaces:**
- Produces: `EventBus` with `emit(event)`, `subscribe(listener): () => void`, `subscribeThread(threadId, listener): () => void`.
- Produces: `fakeDriver: ProviderDriver` whose adapter, on `sendTurn`, emits `turn.started` → `content.delta("hello")` → `item.completed(assistant_text)` → `turn.completed(ok)`.

- [ ] **Step 1: Write the failing test**

`server/src/harness/bus.test.ts`:
```ts
import { test, expect } from "vitest";
import { EventBus } from "./bus.ts";
import { newEventId } from "@localfleet/shared";

test("bus fans out and filters by thread", async () => {
  const bus = new EventBus();
  const all: string[] = [], t1: string[] = [];
  bus.subscribe((e) => all.push(e.threadId));
  bus.subscribeThread("t1", (e) => t1.push(e.threadId));
  bus.emit({ eventId: newEventId(), provider: "fake", threadId: "t1", createdAt: "n", type: "turn.started" });
  bus.emit({ eventId: newEventId(), provider: "fake", threadId: "t2", createdAt: "n", type: "turn.started" });
  expect(all).toEqual(["t1", "t2"]);
  expect(t1).toEqual(["t1"]);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/harness/bus.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement bus + fake driver**

`bus.ts`: a `Set<listener>` for global + `Map<threadId, Set<listener>>`; `emit` calls both.
`fake.ts`: implement `ProviderDriver` with `driverKind:"fake"`, a `ModelCatalog` (`{default:"fake-1",options:[{id:"fake-1",label:"Fake"}]}`), and `create()` returning a `ProviderInstance` whose `adapter.sendTurn` emits the 4 events via the listener registered in `onEvent`. `hasSession` returns true after first turn.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/harness/bus.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/harness/bus.ts server/src/drivers/fake.ts server/src/harness/bus.test.ts
git commit -m "feat(server): event bus and fake driver"
```

---

## Task 6: Provider registry

**Files:**
- Create: `server/src/harness/registry.ts`, `server/src/harness/registry.test.ts`

**Interfaces:**
- Produces: `Registry` with `register(driver: ProviderDriver)`, `ensureInstance(engine, instanceId): Promise<ProviderInstance>`, `getInstance(instanceId)`, `snapshots(): Promise<Record<string, ProviderSnapshot>>`. Unknown engine → throws `ProviderError("missing_cli")` caught by callers into an unavailable snapshot.

- [ ] **Step 1: Write the failing test**

`server/src/harness/registry.test.ts`:
```ts
import { test, expect } from "vitest";
import { Registry } from "./registry.ts";
import { fakeDriver } from "../drivers/fake.ts";
import { EventBus } from "./bus.ts";

test("registers driver and creates instance", async () => {
  const reg = new Registry(new EventBus());
  reg.register(fakeDriver);
  const inst = await reg.ensureInstance("fake", "bot-1");
  expect(inst.driverKind).toBe("fake");
  expect(reg.getInstance("bot-1")).toBe(inst);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/harness/registry.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement registry**

`registry.ts`: `Map<engine, ProviderDriver>` + `Map<instanceId, ProviderInstance>`; `ensureInstance` memoizes by instanceId, calls `driver.create({instanceId, ...})`, wires `instance.adapter.onEvent(e => bus.emit(e))`. On driver failure, rethrow for caller.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/harness/registry.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/harness/registry.ts server/src/harness/registry.test.ts
git commit -m "feat(server): provider registry"
```

---

## Task 7: HTTP + SSE harness server

**Files:**
- Create: `server/src/index.ts`, `server/src/app.ts`, `server/src/app.test.ts`

**Interfaces:**
- Produces HTTP:
  - `GET /health` → `{ ok: true }`
  - `GET /bots` → `Bot[]`; `POST /bots {name,engine,model?,system?}` → `Bot`
  - `POST /threads/:botId/turns {text}` → `{ turnId }` (thread id = botId for MVP)
  - `GET /threads/:botId` → `RuntimeEvent[]`
  - `GET /events` → SSE stream of all `RuntimeEvent`s (each `data: <json>\n\n`)
- `buildApp(deps: { store, registry }): FastifyInstance` for tests.

- [ ] **Step 1: Write the failing test**

`server/src/app.test.ts`:
```ts
import { test, expect } from "vitest";
import { buildApp } from "./app.ts";
import { openStore } from "./store.ts";
import { Registry } from "./harness/registry.ts";
import { EventBus } from "./harness/bus.ts";
import { fakeDriver } from "./drivers/fake.ts";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";

test("create bot then run a turn produces transcript", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-"));
  const bus = new EventBus();
  const reg = new Registry(bus); reg.register(fakeDriver);
  const store = openStore(dir);
  const app = buildApp({ store, registry: reg, bus });
  const bot = await app.inject({ method: "POST", url: "/bots", payload: { name: "B", engine: "fake" } });
  const id = bot.json().id;
  await app.inject({ method: "POST", url: `/threads/${id}/turns`, payload: { text: "hi" } });
  await new Promise((r) => setTimeout(r, 50));
  const t = await app.inject({ method: "GET", url: `/threads/${id}` });
  const types = t.json().map((e: any) => e.type);
  expect(types).toContain("turn.completed");
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/app.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement app + index**

`app.ts`: Fastify instance; routes above; on turn: `store` persists each event by subscribing `bus.subscribeThread` OR the registry already emits to bus — wire a global `bus.subscribe(e => store.appendEvent(e.threadId, e))` once. `POST turns` calls `registry.ensureInstance(bot.engine, botId)` then `adapter.sendTurn({threadId: botId, text, system: bot.system, model: bot.model})`. `/events` SSE: set headers, `bus.subscribe` writing `data: ${JSON.stringify(e)}\n\n`, clean up on close.
`index.ts`: construct real deps, `app.listen({ port: HARNESS_PORT, host: "127.0.0.1" })`, register `lmstudio` + `ghcp` drivers (added in later tasks; guard with dynamic registration).

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/app.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/index.ts server/src/app.ts server/src/app.test.ts
git commit -m "feat(server): fastify http api and sse event stream"
```

---

## Task 8: `lmstudio` driver (OpenAI-compatible)

Adapted from OpenMausBot `server/drivers/openai-compat.ts`.

**Files:**
- Create: `server/src/drivers/lmstudio.ts`, `server/src/testing/fake-openai.ts`, `server/src/drivers/lmstudio.test.ts`

**Interfaces:**
- Produces: `lmstudioDriver: ProviderDriver`. Config: `{ url: string; apiKeyEnv?: string; apiKey?: string }`. Default `url: "http://127.0.0.1:1234/v1"`. Streams SSE chat-completions → `content.delta` events; `capabilities.computerMcp=false`, `images=false`.
- Produces: `startFakeOpenAI(): Promise<{ url, close }>` — a fake server that streams two chunks.

- [ ] **Step 1: Write the failing test**

`server/src/drivers/lmstudio.test.ts`:
```ts
import { test, expect } from "vitest";
import { lmstudioDriver } from "./lmstudio.ts";
import { startFakeOpenAI } from "../testing/fake-openai.ts";

test("streams deltas from an openai-compatible endpoint", async () => {
  const fake = await startFakeOpenAI();
  const inst = await lmstudioDriver.create({
    instanceId: "b1", displayName: "B", environment: {}, enabled: true,
    config: { url: fake.url },
  });
  const deltas: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") deltas.push(e.delta); });
  await inst.adapter.sendTurn({ threadId: "b1", text: "hi" });
  await new Promise((r) => setTimeout(r, 100));
  expect(deltas.join("")).toBe("Hello world");
  await fake.close();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/drivers/lmstudio.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement fake endpoint + driver**

`testing/fake-openai.ts`: `node:http` server; `GET /models` → `{data:[{id:"local-model"}]}`; `POST /chat/completions` → SSE `data:` chunks `{"choices":[{"delta":{"content":"Hello "}}]}` then `"world"` then `[DONE]`.
`lmstudio.ts`: `create()` fetches `/models` for the catalog (fallback default), `sendTurn` POSTs `/chat/completions` with `stream:true`, parses SSE lines, emits `turn.started`, `content.delta` per chunk, `item.completed{itemType:"assistant_text",text}`, `turn.completed{ok:true}`. Provide `generateText`. Keep attribution header.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/drivers/lmstudio.test.ts`
Expected: PASS.

- [ ] **Step 5: Wire into index + commit**

Register `lmstudioDriver` in `index.ts`. 
```bash
git add server/src/drivers/lmstudio.ts server/src/testing/fake-openai.ts server/src/drivers/lmstudio.test.ts server/src/index.ts
git commit -m "feat(server): lmstudio openai-compatible driver"
```

---

## Task 9: Web app scaffold — store, SSE client, API

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/index.html`, `web/src/main.tsx`, `web/src/api.ts`, `web/src/store.ts`, `web/src/store.test.ts`

**Interfaces:**
- Produces: `api` (`listBots`, `createBot`, `sendTurn`, `getThread`), `useFleetStore` (Zustand) with `bots`, `threads: Record<botId, RuntimeEvent[]>`, `applyEvent(e)`, `connectSSE()`.

- [ ] **Step 1: Write the failing test**

`web/src/store.test.ts`:
```ts
import { test, expect } from "vitest";
import { reduce } from "./store.ts";

test("content.delta accumulates assistant text per thread", () => {
  let s = { threads: {} as Record<string, string> };
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "He" } as any);
  s = reduce(s, { type: "content.delta", threadId: "t1", streamKind: "assistant_text", delta: "llo" } as any);
  expect(s.threads["t1"]).toBe("Hello");
});
```

- [ ] **Step 2: Add web package**

`web/package.json`:
```json
{
  "name": "@localfleet/web",
  "version": "0.0.0",
  "type": "module",
  "scripts": { "dev": "vite --port 5199", "build": "vite build" },
  "dependencies": {
    "@localfleet/shared": "workspace:*",
    "react": "^18.3.0", "react-dom": "^18.3.0", "zustand": "^5.0.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.0", "vite": "^5.4.0",
    "@testing-library/react": "^16.0.0", "jsdom": "^25.0.0"
  }
}
```
`web/vite.config.ts`: React plugin; `server.proxy` maps `/bots`,`/threads`,`/events`,`/health` → `http://127.0.0.1:8799`.

- [ ] **Step 3: Implement store + api**

`store.ts`: export a pure `reduce(state, event)` used by the test (handles `content.delta`, `item.completed`, `turn.*`) plus a Zustand `useFleetStore` that keeps full `RuntimeEvent[]` per thread AND a derived streaming string. `api.ts`: typed `fetch` wrappers. `connectSSE()` opens `new EventSource("/events")` and calls `applyEvent`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run web/src/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat(web): app scaffold, sse client, event reducer"
```

---

## Task 10: Chat UI parity — sidebar, transcript, composer

**Files:**
- Create: `web/src/components/Sidebar.tsx`, `web/src/components/Thread.tsx`, `web/src/components/Composer.tsx`, `web/src/App.tsx`, `web/src/theme.css`, `web/src/components/Thread.test.tsx`
- Modify: `web/src/main.tsx`

**Interfaces:**
- Consumes: `useFleetStore`, `api`.
- Produces: a three-pane messaging layout (left bot list with name/last-message/timestamp/unread dot; center transcript with streamed assistant text + tool/activity chips; bottom composer). Dark theme matching the reference frames in `.research/grokbot-video/frames/`.

- [ ] **Step 1: Write the failing test**

`web/src/components/Thread.test.tsx`:
```tsx
import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Thread } from "./Thread.tsx";

test("renders streamed assistant text and a tool chip", () => {
  render(<Thread events={[
    { type: "turn.started", threadId: "t1" } as any,
    { type: "item.started", itemType: "tool", title: "Bash", threadId: "t1" } as any,
    { type: "content.delta", streamKind: "assistant_text", delta: "Hi there", threadId: "t1" } as any,
  ]} />);
  expect(screen.getByText("Hi there")).toBeTruthy();
  expect(screen.getByText(/Bash/)).toBeTruthy();
});
```
Add `web/vitest.setup.ts` with `import "@testing-library/jest-dom"` if using matchers; otherwise assert on `.textContent`. Configure `environment: "jsdom"` for `web/**` via a `web/vitest.config.ts` override.

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run web/src/components/Thread.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement components + theme**

Build `Thread` (maps events → message bubbles + tool chips), `Sidebar` (bot list + "New bot" button that calls `api.createBot`), `Composer` (textarea + send → `api.sendTurn`, optimistic), `App` (layout + `connectSSE()` on mount). Use the reference frames to match dark palette, spacing, and the contact-style list.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run web/src/components/Thread.test.tsx`
Expected: PASS.

- [ ] **Step 5: Manual smoke + commit**

Run `pnpm dev:server` and `pnpm dev:web`; create a bot on `lmstudio`, send a message with LM Studio running; verify streaming.
```bash
git add web/src
git commit -m "feat(web): chat sidebar, transcript, composer with streaming"
```

---

## Task 11: Permission / approval cards

**Files:**
- Create: `web/src/components/PermissionCard.tsx`, `web/src/components/PermissionCard.test.tsx`
- Modify: `web/src/components/Thread.tsx`, `server/src/app.ts`

**Interfaces:**
- Consumes: `request.opened` / `request.resolved` events.
- Produces server route: `POST /threads/:botId/requests/:requestId {behavior:"allow"|"deny"|"answer", message?}` → calls `adapter.respondToRequest`.
- Produces `PermissionCard` with Allow / Deny / (answer input) → posts the decision.

- [ ] **Step 1: Write the failing test**

`web/src/components/PermissionCard.test.tsx`:
```tsx
import { test, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PermissionCard } from "./PermissionCard.tsx";

test("Allow calls onDecide with allow", () => {
  const onDecide = vi.fn();
  render(<PermissionCard req={{ requestId: "r1", requestType: "permission", tool: "Bash", summary: "rm -rf" } as any} onDecide={onDecide} />);
  fireEvent.click(screen.getByText("Allow"));
  expect(onDecide).toHaveBeenCalledWith("r1", { behavior: "allow" });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run web/src/components/PermissionCard.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement card + server route**

`PermissionCard.tsx`: renders tool + summary + Allow/Deny buttons and, for `requestType:"question"`, a text input → `onDecide(requestId,{behavior:"answer",message})`. Thread renders a card for any open request lacking a matching `request.resolved`. Add server route calling `registry.getInstance(botId)?.adapter.respondToRequest(...)`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run web/src/components/PermissionCard.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/PermissionCard.tsx web/src/components/PermissionCard.test.tsx web/src/components/Thread.tsx server/src/app.ts
git commit -m "feat: inline allow/deny/answer permission cards"
```

---

## Task 12: `ghcp` driver — Copilot CLI over ACP

Adapted from OpenMausBot `server/drivers/acp/*`. Uses `--additional-mcp-config` (issue #3889 workaround).

**Files:**
- Create: `server/src/drivers/ghcp.ts`, `server/src/drivers/acp-core.ts`, `server/src/testing/fake-copilot.ts`, `server/src/drivers/ghcp.test.ts`

**Interfaces:**
- Produces: `ghcpDriver: ProviderDriver`. Config: `{ command?: string; extraMcpConfigPath?: string }` (default `command:"copilot"`). Spawns the CLI in ACP mode, performs `initialize` + `session/new`, sends prompts, maps ACP notifications → canonical events. `capabilities.computerMcp=true`, `agentsMcp=true`, `queueing=true`.
- Produces: `startFakeCopilot()` — a fake ACP CLI (a node script) speaking line-delimited JSON-RPC that replies to `initialize`/`session/new` and streams `session/update` text chunks then a stop.

- [ ] **Step 1: Write the failing test**

`server/src/drivers/ghcp.test.ts`:
```ts
import { test, expect } from "vitest";
import { ghcpDriver } from "./ghcp.ts";
import { fakeCopilotCommand } from "../testing/fake-copilot.ts";

test("ACP handshake then streamed assistant text", async () => {
  const inst = await ghcpDriver.create({
    instanceId: "g1", displayName: "G", environment: {}, enabled: true,
    config: { command: fakeCopilotCommand() },
  });
  const out: string[] = [];
  inst.adapter.onEvent((e) => { if (e.type === "content.delta") out.push(e.delta); });
  await inst.adapter.sendTurn({ threadId: "g1", text: "hello" });
  await new Promise((r) => setTimeout(r, 200));
  expect(out.join("")).toContain("pong");
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/drivers/ghcp.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement ACP core + fake CLI + driver**

`acp-core.ts`: a small JSON-RPC-over-stdio client (`spawn`, write `Content-Length`-free line-delimited JSON per ACP, match ids, handle notifications). `fake-copilot.ts`: writes a temp node script + returns its invocation; the script answers `initialize` (protocolVersion), `session/new` (sessionId), and on `session/prompt` emits `session/update` chunks `"pong"` then a `stopReason`. `ghcp.ts`: `create()` starts client + `initialize`; `sendTurn` calls `session/new` (once per thread, cache sessionId) passing MCP via **`--additional-mcp-config`** built from `SendTurnInput.integrations.computer/agents`; maps updates → `content.delta`, `item.*`, `request.opened` (for permission), `turn.completed`. Keep attribution header referencing #3889.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/drivers/ghcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Wire into index + commit**

Register `ghcpDriver` in `index.ts`.
```bash
git add server/src/drivers/ghcp.ts server/src/drivers/acp-core.ts server/src/testing/fake-copilot.ts server/src/drivers/ghcp.test.ts server/src/index.ts
git commit -m "feat(server): github copilot ACP driver with additional-mcp-config workaround (#3889)"
```

---

## Task 13: Desktop VM image

**Files:**
- Create: `docker/Dockerfile`, `docker/README.md`, `server/src/container/image.ts`, `server/src/container/image.test.ts`

**Interfaces:**
- Produces: `IMAGE_TAG = "localfleet/xfce-desktop:mvp"`, `BASE_IMAGE` (pinned `trycua/xfce-cua` digest from `.research/OpenMausBot/server/container-computer.ts`), `buildArgs(): string[]`.

- [ ] **Step 1: Write the failing test**

`server/src/container/image.test.ts`:
```ts
import { test, expect } from "vitest";
import { IMAGE_TAG, BASE_IMAGE, buildArgs } from "./image.ts";
test("image constants and build args", () => {
  expect(IMAGE_TAG).toBe("localfleet/xfce-desktop:mvp");
  expect(BASE_IMAGE.startsWith("docker.io/trycua/xfce-cua")).toBe(true);
  expect(buildArgs()).toContain("build");
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/container/image.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Dockerfile + image.ts**

`docker/Dockerfile`: `FROM docker.io/trycua/xfce-cua@sha256:<pinned>`; `RUN` install an editor (e.g. `mousepad`/`code-oss` or `micro`), a browser if not present, and common tools (`git`, `curl`, `jq`); ensure `/workspace` mountpoint exists and is owned by the desktop user; label `com.localfleet.image`. `image.ts`: export the constants + `buildArgs()` → `["build","-t",IMAGE_TAG,"-f","docker/Dockerfile","."]`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/container/image.test.ts`
Expected: PASS.

- [ ] **Step 5: Manual build + commit**

Run: `docker build -t localfleet/xfce-desktop:mvp -f docker/Dockerfile .` (requires Docker Desktop).
```bash
git add docker server/src/container/image.ts server/src/container/image.test.ts
git commit -m "feat(docker): full xfce desktop image extending trycua/xfce-cua"
```

---

## Task 14: Container manager — per-bot container + shared volume

Adapted from OpenMausBot `server/container-computer.ts`.

**Files:**
- Create: `server/src/container/manager.ts`, `server/src/container/manager.test.ts`

**Interfaces:**
- Produces: `ContainerManager(run: CommandRunner, dataDir)` with:
  - `ensureFor(botId): Promise<{ containerName, viewerPort, socketPath }>` — starts one container per bot, bind-mounts `dataDir/fleet-workspace` → `/workspace`, creates `/workspace/bots/<botId>`.
  - `stop(botId): Promise<void>`, `stopAll(): Promise<void>`, `list(): string[]`.
  - `CommandRunner = (args: string[]) => Promise<{ stdout: string }>` (default wraps `docker`).

- [ ] **Step 1: Write the failing test**

`server/src/container/manager.test.ts`:
```ts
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
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/container/manager.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement manager**

`manager.ts`: `ensureFor` checks `inspect` for an existing running container; if absent, `mkdir` the shared workspace + per-bot subdir, allocate a viewer port (base 6900 + index), `run` with `-v <workspaceDir>:/workspace`, `--memory`, `--cpus`, `--pids-limit`, `-p <viewerPort>:6901`, `--label com.localfleet.bot=<botId>`, image `IMAGE_TAG`. Track `Map<botId, info>`. `stop`/`stopAll` call `docker stop`. Default `CommandRunner` uses `execFile("docker", args)`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/container/manager.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/container/manager.ts server/src/container/manager.test.ts
git commit -m "feat(server): per-bot desktop container manager with shared volume"
```

---

## Task 15: Computer panel + viewer + take-over

**Files:**
- Create: `web/src/components/ComputerPanel.tsx`, `web/src/components/ComputerPanel.test.tsx`
- Modify: `server/src/app.ts`, `web/src/App.tsx`

**Interfaces:**
- Produces server routes: `POST /bots/:botId/computer` → `{ viewerUrl }` (calls `ContainerManager.ensureFor`, returns `http://127.0.0.1:<viewerPort>`); `POST /bots/:botId/computer/control {driver:"user"|"bot"}` → toggles the who-is-driving flag (take-over).
- Produces `ComputerPanel` that requests the computer and embeds `viewerUrl` in an iframe with a Take over / Give back button.

- [ ] **Step 1: Write the failing test**

`web/src/components/ComputerPanel.test.tsx`:
```tsx
import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ComputerPanel } from "./ComputerPanel.tsx";

test("requests a computer and shows the viewer iframe", async () => {
  const api = { startComputer: vi.fn().mockResolvedValue({ viewerUrl: "http://127.0.0.1:6900" }), setControl: vi.fn() };
  render(<ComputerPanel botId="bot-1" api={api as any} />);
  fireEvent.click(screen.getByText(/Start computer/i));
  await waitFor(() => expect(screen.getByTitle("bot-1 desktop")).toBeTruthy());
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run web/src/components/ComputerPanel.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement panel + routes + control flag**

Add a `who-is-driving` `Map<botId, "user"|"bot">` in the app (default `"bot"`); routes as above. `ComputerPanel` calls `api.startComputer(botId)`, renders `<iframe title="bot-1 desktop" src={viewerUrl}/>` and a toggle calling `api.setControl`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run web/src/components/ComputerPanel.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/ComputerPanel.tsx web/src/components/ComputerPanel.test.tsx server/src/app.ts web/src/App.tsx
git commit -m "feat: computer panel with live viewer and take-over"
```

---

## Task 16: Wire computer-use into drivers (GHCP native; LMStudio bridge optional)

**Files:**
- Create: `server/src/container/computer-mcp.ts`, `server/src/container/computer-mcp.test.ts`
- Modify: `server/src/app.ts`, `server/src/drivers/ghcp.ts`

**Interfaces:**
- Produces: `computerIntegration(info): SendTurnInput["integrations"]["computer"]` building the `cua-driver mcp` stdio invocation targeting the container socket; and the `--additional-mcp-config` JSON the GHCP driver passes at spawn.
- Modifies turn flow: when a bot's computer is running and control is `"bot"`, `POST turns` includes `integrations.computer` in `sendTurn`.

- [ ] **Step 1: Write the failing test**

`server/src/container/computer-mcp.test.ts`:
```ts
import { test, expect } from "vitest";
import { computerMcpConfig } from "./computer-mcp.ts";

test("builds additional-mcp-config for cua-driver in the container", () => {
  const cfg = computerMcpConfig({ containerName: "localfleet-bot-1", socketPath: "/run/cua.sock" });
  expect(cfg.mcpServers.computer.command).toContain("docker");
  expect(JSON.stringify(cfg)).toContain("cua-driver");
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/container/computer-mcp.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement + wire**

`computer-mcp.ts`: `computerMcpConfig(info)` → `{ mcpServers: { computer: { command: "docker", args: ["exec","-i",info.containerName,"cua-driver","mcp","--socket",info.socketPath], env: {} } } }`. GHCP driver writes this to a temp file and passes `--additional-mcp-config <file>`. `app.ts` turn flow adds `integrations.computer` when applicable. LMStudio bridge is deferred to Task 16b (optional) — leave `computerMcp=false`.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/container/computer-mcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/container/computer-mcp.ts server/src/container/computer-mcp.test.ts server/src/app.ts server/src/drivers/ghcp.ts
git commit -m "feat(server): mount container cua-driver mcp into ghcp turns"
```

---

## Task 17: Basic routines

Adapted from OpenMausBot `server/routines.ts` (scheduling only).

**Files:**
- Create: `server/src/routines/scheduler.ts`, `server/src/routines/scheduler.test.ts`
- Modify: `server/src/store.ts` (routines table), `server/src/app.ts` (routes), `web/src/components/Routines.tsx`

**Interfaces:**
- Produces: store `createRoutine({botId,prompt,intervalMs})`, `listRoutines(botId)`, `deleteRoutine(id)`; `Scheduler(store, runTurn)` with `start()`, `stop()`, `tick(now)` firing due routines by enqueuing `runTurn(botId, prompt)`.
- Produces routes: `GET/POST/DELETE /bots/:botId/routines`.

- [ ] **Step 1: Write the failing test**

`server/src/routines/scheduler.test.ts`:
```ts
import { test, expect, vi } from "vitest";
import { Scheduler } from "./scheduler.ts";

test("tick fires a routine whose interval elapsed and reschedules", () => {
  const routines = [{ id: "r1", botId: "b1", prompt: "check", intervalMs: 1000, lastRunAt: 0 }];
  const store = { dueRoutines: (now: number) => routines.filter((r) => now - r.lastRunAt >= r.intervalMs), markRun: vi.fn((id, now) => { routines[0].lastRunAt = now; }) };
  const runTurn = vi.fn();
  const s = new Scheduler(store as any, runTurn);
  s.tick(1500);
  expect(runTurn).toHaveBeenCalledWith("b1", "check");
  s.tick(1600);
  expect(runTurn).toHaveBeenCalledTimes(1); // not due again yet
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run server/src/routines/scheduler.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement scheduler + store + routes + UI**

`scheduler.ts`: `tick(now)` iterates `store.dueRoutines(now)`, calls `runTurn`, `store.markRun`. `start()` sets `setInterval(()=>this.tick(Date.now()), 30_000)`. Add `routines` table + methods. `runTurn` in app = same path as `POST turns`. `Routines.tsx` lists/creates routines.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run server/src/routines/scheduler.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/routines web/src/components/Routines.tsx server/src/store.ts server/src/app.ts
git commit -m "feat: basic interval routines"
```

---

## Task 18: Build the web bundle for the supervisor

**Files:**
- Modify: `web/vite.config.ts` (build `outDir: "../supervisor/web-dist"`), root `package.json` (`build:web` script)
- Create: `web/src/config.ts` (API base resolves to same-origin in prod)

**Interfaces:**
- Produces: `pnpm build:web` → static bundle the harness can serve.

- [ ] **Step 1: Add build script + static serving test**

Add to `server/src/app.ts` a `@fastify/static` mount of `supervisor/web-dist` when it exists; test that `GET /` returns 200 when a dummy `index.html` is present.

`server/src/static.test.ts`:
```ts
import { test, expect } from "vitest";
import { buildApp } from "./app.ts";
// ...construct app with a temp web-dist containing index.html, assert GET / == 200
```

- [ ] **Step 2: Run to verify fail** → **Step 3: Implement** (`@fastify/static`) → **Step 4: Run pass**

Run: `pnpm vitest run server/src/static.test.ts`

- [ ] **Step 5: Commit**

```bash
git add web/vite.config.ts web/src/config.ts server/src/app.ts server/src/static.test.ts package.json
git commit -m "feat: serve built web bundle from harness"
```

---

## Task 19: Electron supervisor — tray, background, single instance

**Files:**
- Create: `supervisor/package.json`, `supervisor/src/main.ts`, `supervisor/src/harness-process.ts`, `supervisor/src/harness-process.test.ts`, `supervisor/assets/tray.png`

**Interfaces:**
- Produces: `HarnessProcess` with `start(): Promise<{ port }>` (spawns `tsx server/src/index.ts`, waits for `/health`), `stop(): Promise<void>`.
- Produces Electron main: single-instance lock; tray with **Open** (`shell.openExternal("http://127.0.0.1:8799")`) and **Exit**; no main window.

- [ ] **Step 1: Write the failing test**

`supervisor/src/harness-process.test.ts`:
```ts
import { test, expect } from "vitest";
import { waitForHealth } from "./harness-process.ts";
import { createServer } from "node:http";

test("waitForHealth resolves when /health returns ok", async () => {
  const srv = createServer((_, res) => res.end(JSON.stringify({ ok: true })));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as any).port;
  await expect(waitForHealth(port, 2000)).resolves.toBe(true);
  srv.close();
});
```

- [ ] **Step 2: Add supervisor package**

`supervisor/package.json`:
```json
{
  "name": "@localfleet/supervisor",
  "version": "0.0.0",
  "type": "module",
  "scripts": { "start": "electron ." },
  "main": "src/main.ts",
  "dependencies": { "electron": "^32.0.0" }
}
```

- [ ] **Step 3: Implement harness-process + main**

`harness-process.ts`: `waitForHealth(port, timeout)` polls `GET /health`; `HarnessProcess.start()` spawns the harness (via `tsx`), resolves after health. `main.ts`: `app.requestSingleInstanceLock()`; on `ready` build `Tray` with a `Menu` (Open, Exit); `Exit` triggers shutdown (Task 20). No `BrowserWindow` for the main UI.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run supervisor/src/harness-process.test.ts`
Expected: PASS.

- [ ] **Step 5: Manual smoke + commit**

Run `pnpm build:web && pnpm start`; verify tray icon; Open launches the browser to the app.
```bash
git add supervisor
git commit -m "feat(supervisor): electron tray, single-instance, background harness"
```

---

## Task 20: Graceful shutdown with progress

**Files:**
- Create: `supervisor/src/shutdown.ts`, `supervisor/shutdown.html`, `supervisor/src/shutdown.test.ts`
- Modify: `supervisor/src/main.ts`, `server/src/app.ts` (add `POST /admin/stop-containers` + `GET /admin/shutdown-events` SSE)

**Interfaces:**
- Produces: `runShutdown(steps): AsyncGenerator<{ step, status }>` yielding progress for: `stopping turns`, `stopping containers`, `flushing store`, `done`.
- Produces a small Electron `BrowserWindow` loading `shutdown.html` that subscribes to progress, then `app.quit()`.

- [ ] **Step 1: Write the failing test**

`supervisor/src/shutdown.test.ts`:
```ts
import { test, expect, vi } from "vitest";
import { runShutdown } from "./shutdown.ts";

test("shutdown yields ordered progress and calls cleanup", async () => {
  const stopContainers = vi.fn().mockResolvedValue(undefined);
  const flush = vi.fn().mockResolvedValue(undefined);
  const steps: string[] = [];
  for await (const p of runShutdown({ stopContainers, flush })) steps.push(`${p.step}:${p.status}`);
  expect(steps).toEqual([
    "turns:done", "containers:running", "containers:done", "store:running", "store:done", "all:done",
  ]);
  expect(stopContainers).toHaveBeenCalled();
  expect(flush).toHaveBeenCalled();
});
```

- [ ] **Step 2: Run to verify fail**

Run: `pnpm vitest run supervisor/src/shutdown.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement shutdown generator + window + admin routes**

`shutdown.ts`: async generator performing the ordered steps, yielding `{step,status}`. `main.ts` Exit handler: open a small always-on-top `BrowserWindow` with `shutdown.html`, drive the generator, post progress via `webContents.send`, then quit. Add harness admin routes so the supervisor can ask it to stop containers and flush before the harness process is killed.

- [ ] **Step 4: Run tests**

Run: `pnpm vitest run supervisor/src/shutdown.test.ts`
Expected: PASS.

- [ ] **Step 5: Manual smoke + commit**

Start app, create a bot with a running computer, click tray **Exit**, verify the progress window shows steps and containers are stopped (`docker ps` empty of `localfleet-*`).
```bash
git add supervisor/src/shutdown.ts supervisor/shutdown.html supervisor/src/shutdown.test.ts supervisor/src/main.ts server/src/app.ts
git commit -m "feat(supervisor): graceful shutdown with progress window and container cleanup"
```

---

## Task 21: One-command setup scripts + README

**Files:**
- Create: `scripts/setup.ps1`, `scripts/setup.sh`, `README.md`, `scripts/setup.test.ts` (server workspace or a `scripts` package)

**Interfaces:**
- Produces: `setup.ps1` / `setup.sh` that verify prerequisites (Node >=24, pnpm, Docker), `pnpm install`, `pnpm build:web`, build the Docker image, and `pnpm start`.

- [ ] **Step 1: Write the failing test**

A lightweight parse test asserting the scripts contain the required steps (guards against drift):
```ts
import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
test("setup.sh runs install, build, image, start", () => {
  const sh = readFileSync("scripts/setup.sh", "utf8");
  for (const needle of ["pnpm install", "build:web", "docker build", "pnpm start"]) expect(sh).toContain(needle);
});
```

- [ ] **Step 2: Run to verify fail** → **Step 3: Write scripts + README** → **Step 4: Run pass**

`setup.ps1` (Windows primary): check `node -v` >= 24, `corepack enable`/`pnpm`, `docker info`; then `pnpm install`; `pnpm build:web`; `docker build -t localfleet/xfce-desktop:mvp -f docker/Dockerfile .`; `pnpm start`. `setup.sh` mirrors it. `README.md`: quick start = "clone, run `./scripts/setup.sh` (or `scripts\setup.ps1`)", prerequisites, LM Studio + Copilot login notes.

Run: `pnpm vitest run scripts/setup.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts README.md
git commit -m "chore: one-command setup scripts and readme"
```

---

## Task 22: End-to-end smoke checklist (manual, no code)

**Files:** none (documented verification).

- [ ] Start LM Studio (serve a model). Run `scripts/setup.*`. Tray appears; **Open** loads the app.
- [ ] Create an `lmstudio` bot, send a message → streamed reply appears.
- [ ] Create a `ghcp` bot (after `copilot` login), send a message → streamed reply; a shell action shows an Allow/Deny card.
- [ ] Open the Computer panel for the `ghcp` bot → container starts, viewer shows the XFCE desktop; the bot performs a click; **Take over** pauses its hands.
- [ ] Verify two bots see the same `/workspace` (create a file via one bot, read it via the other).
- [ ] Create a routine (every 1 min) → fires and posts back.
- [ ] Tray **Exit** → progress window shows steps; `docker ps` has no `localfleet-*`.

---

## Self-Review

**1. Spec coverage:**
- §4 architecture (3 processes) → Tasks 7, 9–11, 19–20. ✓
- §6 lmstudio driver → Task 8; ghcp driver + #3889 → Task 12. ✓
- §7 desktop VM + shared FS → Tasks 13–15; computer-use wiring → Task 16. ✓
- §8 permission cards → Task 11. ✓
- §9 routines → Task 17. ✓
- §10 persistence/secrets → Tasks 4, 3 (secrets write-only enforced in config/store; ensure `POST /bots` never echoes secrets — covered by not storing engine secrets in the Bot row; engine secrets live in config env). ✓
- §11 tray/background/graceful shutdown/setup script → Tasks 19–21. ✓
- §13 testing approach → each task is TDD; fakes in Tasks 5, 8, 12, 14. ✓
- Non-goals (Composio/cloud/packaging) → not present. ✓

**2. Placeholder scan:** Driver internals in Tasks 8/12 and Dockerfile specifics in Task 13 reference the upstream files under `.research/OpenMausBot/` to copy exact shapes — these are concrete sources, not TODOs. Container socket/`cua-driver` invocation in Task 16 mirrors OpenMausBot `container-computer.ts` (`CUA_SOCKET`, `cua-driver mcp`). No "TBD"/"handle edge cases" placeholders remain.

**3. Type consistency:** `RuntimeEvent`, `ProviderDriver/Adapter`, `SendTurnInput.integrations.computer` (Task 2) are consumed unchanged in Tasks 5–8, 12, 16. `ContainerManager.ensureFor` returns `{containerName,viewerPort,socketPath}` used by Tasks 15–16. `runShutdown({stopContainers,flush})` shape matches Task 20 test and `main.ts` usage.

Gaps fixed inline: added Task 18 (serve built bundle) so the supervisor's **Open** loads a real app in production; added explicit `who-is-driving` flag in Task 15 consumed by Task 16 turn-gating.
