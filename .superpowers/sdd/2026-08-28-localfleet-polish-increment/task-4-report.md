# Task 4 Report

## Status

Implemented Task 4 in `D:\Projects\LocalFleet` on top of base `b8b4741eeedf0a30dfba7d0a85ce5055a230e58c`.

## RED

- Added failing registry tests for `describeEngines()` and `reloadEngines()` in `server/src/harness/registry.test.ts`.
- Added failing LM Studio/OpenAI-compatible tests for live probing, catalog refresh, and bearer-header redaction in `server/src/drivers/lmstudio.test.ts`.
- Added a failing GHCP probe test in `server/src/drivers/ghcp.test.ts`.
- Verified RED with:

```bash
pnpm exec vitest run server/src/harness/registry.test.ts server/src/drivers/lmstudio.test.ts
```

- Observed expected failures for missing `describeEngines`, `reloadEngines`, `probe`, and `createOpenAiCompatibleDriver` behavior.

## GREEN

- Extended `shared/src/contracts.ts` with `EngineDescription` and optional driver hooks `probe()` and `loadModels()`.
- Updated `server/src/harness/registry.ts` to:
  - decode persisted config per engine,
  - describe engines without failing the whole array when one probe fails,
  - refresh model catalogs through the driver hook,
  - reload selected engines by disposing cached instances.
- Extracted reusable OpenAI-compatible behavior in `server/src/drivers/lmstudio.ts` and preserved `lmstudioDriver` as the public LM Studio export.
- Added `server/src/drivers/openai-remote.ts` for the persisted remote OpenAI-compatible engine.
- Added LM Studio/OpenAI-compatible probe and live catalog support with API-key redaction.
- Added a bounded GHCP ACP `initialize` probe in `server/src/drivers/ghcp.ts`.
- Wired persisted engine config and `openai-remote` registration in `server/src/index.ts`.
- Extended `server/src/testing/fake-openai.ts` to support deterministic auth/catalog/failure tests.
- Updated `server/src/drivers/fake.ts` so reload can be asserted through public snapshot behavior.

## Files

- `shared/src/contracts.ts`
- `server/src/harness/registry.ts`
- `server/src/harness/registry.test.ts`
- `server/src/drivers/lmstudio.ts`
- `server/src/drivers/lmstudio.test.ts`
- `server/src/drivers/openai-remote.ts`
- `server/src/drivers/ghcp.ts`
- `server/src/drivers/ghcp.test.ts`
- `server/src/drivers/fake.ts`
- `server/src/testing/fake-openai.ts`
- `server/src/index.ts`

## Verification

Focused tests:

```bash
pnpm exec vitest run server/src/harness/registry.test.ts server/src/drivers/lmstudio.test.ts server/src/drivers/ghcp.test.ts
```

Result: pass, 10 tests.

Typecheck:

```bash
pnpm typecheck
```

Result: pass.

Full suite:

```bash
pnpm test
```

Result: pass, 22 files and 43 tests.

## Self-Review

- Provider detection uses driver-level `probe()` and `loadModels()` hooks rather than creating fake bot instances.
- OpenAI-compatible API keys are used only in Authorization headers and are redacted from surfaced error text.
- LM Studio retains its fallback catalog for instance creation while `loadModels()` fails explicitly with `ProviderError("model_catalog_outage", ...)`.
- GHCP behavior is still limited to bounded ACP initialization; no early ACP fallback work was added.
- No HTTP routes were added.

## Concerns

- `reloadEngines()` removes an instance from the registry cache even if `dispose()` throws. That keeps reload deterministic for callers, but underlying child-process cleanup remains best-effort in that failure mode.

## Fix Round 1

Commands:

```bash
pnpm exec vitest run server/src/harness/registry.test.ts server/src/drivers/lmstudio.test.ts server/src/drivers/ghcp.test.ts
```

```bash
pnpm typecheck
```

```bash
pnpm test
```

Output:

```text
Focused tests: 3 files passed, 10 tests passed.
Typecheck: tsc -b completed successfully.
Full suite: 22 files passed, 43 tests passed.
```