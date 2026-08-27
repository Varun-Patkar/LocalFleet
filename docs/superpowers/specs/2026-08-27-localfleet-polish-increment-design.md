# LocalFleet Polish Increment — Design Spec

Date: 2026-08-27
Status: Draft for review → next: writing-plans
Builds on: `2026-08-27-localfleet-mvp-design.md` (MVP shipped on branch `localfleet-mvp`)

## 1. Summary

The LocalFleet MVP works end-to-end for LM Studio, but has functional bugs and a
bare UI. This increment fixes the bugs and delivers the settings/onboarding/UX
polish: a modern OpenMausBot-style UI, a Settings page, a provider-detection
splash, model dropdowns, a bot right-click context menu, and correct GitHub
Copilot (GHCP) streaming.

## 2. Bugs fixed (root causes confirmed in code + against the real CLI)

### 2.1 GHCP produces no response
`server/src/drivers/ghcp.ts` launches the CLI with `ACP_ARGS = ["--stdio"]`. The
real `copilot` CLI (v1.0.81) has **no `--stdio` flag**; ACP mode is started with
**`--acp`** (`copilot --help`: "--acp  Start as Agent Client Protocol server").
The fake CLI ignored unknown args, so unit tests passed while the real CLI never
entered ACP mode.

Confirmed from the upstream bug report (github/copilot-cli#3889): the ACP
**handshake and `session/new` succeed**; only per-session `mcpServers` supplied in
`session/new` are accepted-but-not-connected. So ACP is the correct transport.

Fixes:
- `ACP_ARGS = ["--acp"]`.
- Pass the additional MCP config as an **`@`-prefixed file path**:
  `--additional-mcp-config @<path>` (the CLI treats a non-`@` value as inline
  JSON, so a bare path is invalid). Verified flag semantics from `copilot --help`.
- Thread the bot's model through as `--model <id>` when set.
- Keep the per-bot process model: one `copilot` process per bot instance means
  the process-level `--additional-mcp-config` is effectively per-bot scoped —
  the #3889 per-session limitation does not affect us.
- **Fallback:** if the ACP `initialize` handshake fails or times out, degrade to a
  non-interactive `copilot -p <prompt> --allow-all-tools` wrapper that emits the
  same canonical events (no live streaming, one assistant block). Surface a clear
  `runtime.error{setup:true}` if the CLI is missing or not logged in.

### 2.2 The user's sent message never renders (LM Studio and GHCP)
The harness emits only assistant/tool events; the composer sends the turn but
nothing represents the user's text, so it never appears — and on refresh there is
no record of it. Fix: at the start of every turn, the harness **appends and emits
a user-message event** so it is persisted, streamed live over SSE, and reloaded on
refresh.
- Shared: extend the `RuntimeEvent` union with
  `{ type: "item.completed"; itemType: "user_text"; text: string }` (add to the
  existing `item.completed` variants). Update `third_party/NOTICE` note if needed.
- Server `POST /threads/:botId/turns`: build the user event, `appendEvent` + emit
  on the bus **before** `sendTurn`.
- Web reducer + `Thread`: render `user_text` as a right-aligned user bubble.

### 2.3 Chat is blank after refresh
`web/src/store.ts` fills `threads` only from live SSE; history from
`GET /threads/:botId` is never loaded, and `activeBot` is `useState` (lost on
reload). Fixes:
- Load `getThread(botId)` when a bot becomes active; **merge/dedupe by `eventId`**
  into `threads[botId]` so live SSE + history coexist without duplicates.
- Persist `activeBot` to `localStorage` and restore it on mount.

### 2.4 No favicon
`web/index.html` has no icon. Add `web/public/favicon.svg` (+ png) and link it;
reuse the tray-icon mark for brand consistency.

## 3. New harness API

All loopback-only; secrets write-only (UI sees only `configured: true`).

- `GET /engines` → array of
  `{ engine, displayName, access, state: "available"|"unavailable", reason?,
     authenticated?, version?, billing?, install: { command{darwin,win32,linux}?,
     docsUrl?, signInCommand?, needsNode? }, models: { default, options[] } }`.
  Built from the registry (a new `describeEngines()` that pairs each registered
  driver's `metadata`/`install`/`models` with a `snapshot()`), so onboarding, the
  model picker, and Settings all render from one source.
- `GET /engines/:engine/models` → refreshed `ModelCatalog`.
- `GET /config` → non-secret config view:
  `{ lmstudio: { url }, openaiCompat: { url, apiKeyConfigured: boolean },
     defaults: { [engine]: modelId } }`.
- `PUT /config` → accepts partial updates incl. a write-only `openaiCompat.apiKey`;
  persists to `~/.localfleet/config.json`; hot-reloads affected driver instances.
- `PATCH /bots/:id` → `{ name?, model?, system?, pinned?, unread?, hidden? }`.
- `DELETE /bots/:id`.
- `POST /bots/:id/duplicate` → new bot copying engine/model/system, name "… copy".

### Store / config changes
- `Bot` gains `model?`, `system?`, `pinned?: boolean`, `unread?: boolean`,
  `hidden?: boolean`. Migration: default absent columns.
- `config.json` schema: `{ engines: { lmstudio:{url}, openaiCompat:{url, apiKey} },
  defaults: {…} }`. Secrets never returned by `GET /config`.
- The `lmstudio` driver reads its base URL from config (not hardcoded); an
  `openai-remote` engine (same driver, remote config) is offered when configured.

## 4. Settings page

A modal reachable from the sidebar footer gear and from the splash. Dropdowns and
toggles only — no free-text where a choice exists. Sections:
- **LM Studio** — base URL (editable), live **detected** badge (reachable?), and a
  **default model** dropdown populated from `GET /engines/lmstudio/models`.
- **Remote OpenAI-compatible** — base URL, API key (write-only; shows
  "configured"), model dropdown.
- **GitHub Copilot** — detected/login **status** (version, authenticated), an
  **Install** button that surfaces the platform `install.command` and
  `signInCommand` (copy-to-run; we do not silently shell out), docs link.
- **Defaults** — default model per provider (dropdowns).

## 5. Onboarding splash

Shown on first run and whenever no provider is `available`. A dismissible overlay
listing each provider with a status badge (✓ ready / ⚠ needs setup / ⬇ install)
and actions (Install command, Docs, or "Configure" → opens the matching Settings
section). Persist a `onboardingDismissed` flag; always reachable later from
Settings. Never blocks using an already-ready provider.

## 6. Bot right-click context menu

Right-click a sidebar contact → menu: **Edit** (name / model / system prompt via
dropdowns + textarea), **Rename**, **Duplicate**, **Pin**, **Mark unread**,
**Delete** (with confirm). Pinned bots sort to the top; unread shows a dot; each
action calls the new bot endpoints and updates the store. (Hide is supported by
the API but not surfaced in this increment's menu.)

## 7. Modern UI overhaul (OpenMausBot-style)

Full visual overhaul using the **frontend-design** skill, referencing the
OpenMausBot look captured in `.research/` (frames + screenshots). Scope:
- Design tokens (dark palette, radii, spacing, elevation, typography) in one CSS
  layer; a light theme is out of scope this increment.
- **Sidebar**: contact rows with avatar/initial, name, last-message preview,
  timestamp, unread dot, pinned section; collapsible on narrow widths.
- **Chat**: rounded left/right bubbles (assistant/user), streaming caret,
  tool/activity chips, permission cards restyled, sticky header with bot identity.
- **Right rail**: computer panel (viewer + take-over) and routines as tabs.
- **Composer**: auto-grow, send affordance, disabled states.
- **Settings modal + splash** styled to match.
- Responsive: three-pane → collapsible panels under a breakpoint.

## 8. Testing

Vitest (node + jsdom projects as today) plus a real GHCP runtime smoke:
- shared: `user_text` event type compiles + narrows.
- server: user-message event appended+emitted before turn; `/engines` shape +
  write-only secrets in `/config`; `PATCH`/`DELETE`/`duplicate` bots; ghcp uses
  `--acp` and `@`-prefixed config, model flag, and falls back to `-p` on handshake
  failure (updated fake copilot that speaks real ACP shapes and a failure mode).
- web: reducer renders `user_text`; thread-history merge dedupes by `eventId`;
  `activeBot` persists to localStorage; Settings + context-menu + splash component
  tests (dropdowns present, actions call the right endpoints).
- Manual runtime smoke: real `copilot --acp` streams a reply into a bot; refresh
  keeps history + active bot; create/edit/delete bots via context menu.

## 9. Non-goals (this increment)

Light theme, voice/phone/cloud, channels/chief-of-staff/webhooks/team-import
(still deferred), and packaging/signing. Hide action in the context menu (API
only). No change to the container/computer or routines internals beyond styling.

## 10. Risks

- Real ACP notification shapes may differ slightly from our fake; mitigated by
  smoking against the live CLI and the `-p` fallback.
- Adding `user_text` to the shared union touches a lifted file — keep the trim and
  attribution intact; update all `RuntimeEvent` consumers.
- Config hot-reload of driver instances must not drop in-flight turns.
