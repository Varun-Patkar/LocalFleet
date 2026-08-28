# Task 3 Report: Persistent Write-Only Engine Configuration

## Commit
- `902a22f531633d27ab33bdd0b504c81b528dd9f3` - `feat: persist engine configuration`

## RED
Focused config-store test run before implementation failed as expected because the repository file did not exist:

```text
pnpm exec vitest run server/src/config-store.test.ts
Error: Failed to load url ./config-store.ts (resolved id: ./config-store.ts) in D:/Projects/LocalFleet/server/src/config-store.test.ts. Does the file exist?
```

## GREEN
Focused repository tests passed after implementation:

```text
pnpm exec vitest run server/src/config-store.test.ts
5 tests passed
```

Typecheck passed:

```text
pnpm typecheck
exit code 0
```

Full suite passed once:

```text
pnpm test
36 tests across 22 test files passed
```

## Files Changed
- `server/src/config-store.ts` - new file-backed config repository with default config, nested merge, redacted public view, startup JSON parsing, and temp-file rename writes.
- `server/src/config-store.test.ts` - new tests for persistence, reopen behavior, nested partial updates, redaction, and malformed JSON handling.
- `server/src/config.ts` - added `CONFIG_FILENAME` and used it in the shared path helper.

## Self-Review
- `read()` returns the nested `AppConfig` shape, while `publicView()` returns only the safe flattened engine projection plus `defaults`.
- Partial updates merge nested engine fields explicitly, so updating LM Studio does not clear the OpenAI-compatible API key.
- Existing malformed JSON now fails on startup with the config path in the error message rather than being replaced.
- Writes go through `config.json.tmp` before rename, matching the atomic-write requirement.

## Concerns
- There is no direct test for the temp-file lifecycle itself; validation covers the observable persistence behavior instead.
- The rename path relies on Node's filesystem semantics on Windows, which should be acceptable here but is worth keeping in mind if config writes are later hardened further.

## Fix Round 1

### RED
- Added a focused regression test in [server/src/config-store.test.ts](server/src/config-store.test.ts) for `null` config JSON.
- Command: `pnpm exec vitest run server/src/config-store.test.ts`
- Output: the new test failed because `openConfigStore()` returned defaults instead of throwing, with 1 failed test and 5 passed.

### GREEN
- Updated [server/src/config-store.ts](server/src/config-store.ts) so syntactically valid non-object JSON now throws `Failed to load config from <path>: expected a JSON object, got null`.
- Command: `pnpm exec vitest run server/src/config-store.test.ts`
- Output: 6 tests passed.

### Validation
- `pnpm typecheck` succeeded.
- `pnpm test` succeeded with 22 test files and 37 tests passing.

### Files
- [server/src/config-store.ts](server/src/config-store.ts)
- [server/src/config-store.test.ts](server/src/config-store.test.ts)
- [.superpowers/sdd/2026-08-28-localfleet-polish-increment/task-3-report.md](.superpowers/sdd/2026-08-28-localfleet-polish-increment/task-3-report.md)

### Self-review
- The loader now fails loudly for non-object JSON instead of silently substituting defaults.
- The error message includes the config path and matches the startup-failure style used for parse errors.
- Scope stayed limited to the reported finding; the deferred `configPath` helper refactor was left untouched.
