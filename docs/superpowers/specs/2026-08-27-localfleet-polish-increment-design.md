# LocalFleet Polish Increment — Design Spec

Date: 2026-08-27
Updated: 2026-08-28
Status: Approved → implementation plan: `../plans/2026-08-28-localfleet-polish-increment.md`
Builds on: `2026-08-27-localfleet-mvp-design.md` (MVP shipped on branch `localfleet-mvp`)

## 1. Summary

The LocalFleet MVP works end-to-end for LM Studio, but has functional bugs, a
bare UI, and an awkward browser-first startup flow. This increment fixes the
bugs and delivers the settings/onboarding/UX polish: a modern OpenMausBot-style
UI with its current animations and menu behaviors, animated bot avatars, a
Settings page, a provider-detection splash, model dropdowns, a bot right-click
context menu, correct GitHub Copilot (GHCP) streaming, and an Electron-first
desktop lifecycle that starts visibly but continues in the tray when hidden.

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

### 2.5 Startup occupies the terminal and does not open the app
Both setup scripts end with foreground `pnpm start`, so the launching terminal
remains occupied. The Electron supervisor creates only a tray icon and its
**Open** action calls `shell.openExternal`, so the user sees no app window until
they use the tray menu, and then gets a browser tab despite Electron already
being present.

This increment replaces that browser-first behavior with an Electron-first
desktop lifecycle:
- After the harness is ready, create, show, and focus one main `BrowserWindow`
  loading the loopback web app. Create the tray icon during the same launch.
- The window close button hides the main window to the tray. Bots, routines,
  containers, and the harness continue running.
- Tray **Open**, app activation, and a second launch restore and focus the same
  window without reloading it or starting another harness.
- Only tray **Exit** sets the supervisor's quitting state, bypasses close-to-tray,
  runs the existing graceful shutdown sequence, and quits Electron.
- External HTTP(S) links open in the default browser; the LocalFleet UI itself
  remains in Electron.
- The supervisor tracks explicit `starting`, `ready`, `hidden`, and `quitting`
  states so window-close handling cannot race shutdown.

The setup scripts remain attached while checking prerequisites, installing,
building, and verifying startup. They start the supervisor as a separate process
and wait for both the harness health check and Electron renderer-ready signal.
On success they detach LocalFleet and exit with code 0, allowing a standalone
PowerShell or shell window to close. On failure or timeout they terminate the
partial process tree, print the actionable startup error, and exit nonzero; a
standalone PowerShell launcher remains visible so the error can be read. Starting
LocalFleet while it is already running focuses the existing window and succeeds.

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

## 7. Modern UI overhaul (current OpenMausBot interaction parity)

Full visual overhaul using the **frontend-design** skill, referencing the
current OpenMausBot implementation captured in `.research/` (components,
motion system, frames, and screenshots). "OpenMausBot-style" means interaction
parity on LocalFleet's existing surfaces, not only similar colors. Do not import
unrelated OpenMausBot product features. Preserve Apache-2.0 attribution for any
adapted code or assets in `third_party/NOTICE`. Scope:
- Design tokens (dark palette, radii, spacing, elevation, typography) in one CSS
  layer; a light theme is out of scope this increment.
- **Animated bot avatars**: adapt the upstream avatar/motion approach and map
  canonical LocalFleet runtime state to idle, switching, thinking, working/tool
  use, success, error, and unread reactions. Motion conveys state and is not
  continuous decoration.
- **Sidebar**: contact rows with animated avatar, name, last-message preview,
  timestamp, unread dot, pinned section; animate selection/bot switching and
  collapse on narrow widths.
- **Chat**: rounded left/right bubbles (assistant/user), streaming caret,
  thinking shimmer, message entry, tool/activity chips, permission cards
  restyled, sticky header with bot identity, and state transitions that drive the
  active avatar.
- **Right rail**: computer panel (viewer + take-over) and routines as tabs, with
  panel and tab transitions.
- **Composer**: auto-grow, send affordance, disabled states, and polished
  attachment/model menu transitions where those controls are present.
- **Settings modal + splash**: styled to match with purposeful open/close and
  section transitions.
- **Menus**: icon-led items, separators, destructive styling, viewport-aware
  positioning, and dismissal on outside click, Escape, or window blur. Bot menus
  open by mouse right-click and by the keyboard Context Menu key or `Shift+F10`.
- **Electron text menus**: native undo, redo, cut, copy, paste, spelling
  suggestions, and select-all actions for editable fields; link actions remain
  available without replacing the app-level bot menu.
- **Motion accessibility**: honor `prefers-reduced-motion`; remove nonessential
  movement while preserving visible state and progress feedback.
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
  tests (dropdowns present, actions call the right endpoints); runtime-state to
  avatar-state mapping; context-menu viewport positioning, dismissal, and
  keyboard access; reduced-motion behavior.
- supervisor: main window appears on launch; close hides to tray; tray **Open**,
  activation, and second-instance launch restore/focus it without reload; only
  tray **Exit** quits; external links open in the default browser; shutdown still
  runs in order.
- scripts: successful startup waits for readiness then detaches; failed/timed-out
  startup prints the error, exits nonzero, and cleans up the partial process tree;
  launching while already running focuses the existing instance and succeeds.
- Manual runtime smoke: real `copilot --acp` streams a reply into a bot; refresh
  keeps history + active bot; create/edit/delete bots via context menu; launching
  from a fresh standalone PowerShell window opens the Electron app and tray, then
  closes the launcher only after readiness; the window close button hides to the
  tray and tray **Exit** performs graceful shutdown. Check desktop and narrow
  layouts for clipped menus, text overlap, and broken transitions.

## 9. Non-goals (this increment)

Light theme, voice/phone/cloud, channels/chief-of-staff/webhooks/team-import
(still deferred), OS-login auto-start, selectable browser/desktop modes, and
packaging/signing. Hide action in the context menu remains API-only. No change to
the container/computer or routines internals beyond styling.

## 10. Risks

- Real ACP notification shapes may differ slightly from our fake; mitigated by
  smoking against the live CLI and the `-p` fallback.
- Adding `user_text` to the shared union touches a lifted file — keep the trim and
  attribution intact; update all `RuntimeEvent` consumers.
- Config hot-reload of driver instances must not drop in-flight turns.
- Close-to-tray can accidentally block real shutdown; mitigate with one explicit
  quitting state covered by lifecycle tests.
- A detached child can hide early startup failures; mitigate by waiting for both
  harness health and renderer readiness before detaching and cleaning up on
  timeout.
- Upstream avatar and motion code can bring unrelated assumptions; adapt only the
  state/motion pieces LocalFleet uses, preserve attribution, and test the mapping
  against canonical runtime events.
