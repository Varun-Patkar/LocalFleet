# LocalFleet — MVP Design Spec

Date: 2026-08-27
Status: Approved design (pending written-spec review) → next: writing-plans
Author: LocalFleet team

## 1. Summary

LocalFleet is a **local-first "team of AI bots in a chat app"** — an independent,
from-scratch project inspired by Grok Bot and the open-source OpenMausBot. Every
bot in the sidebar is a real agent with its own persona, model, and a full Linux
desktop computer. You chat with bots like contacts, watch them work, and approve
what matters.

LocalFleet's distinguishing goals vs. OpenMausBot:

1. **UI parity** with the OpenMausBot / Grok Bot chat experience.
2. **LLMs from two sources only**: a local/remote **OpenAI-compatible** endpoint
   (LM Studio by default) and **GitHub Copilot CLI** (to use an otherwise
   under-used org allowance).
3. **A full-desktop Local VM** (not a bare sandbox) with a **shared filesystem**
   across all bots so they can collaborate by exchanging real paths.
4. **Zero-ceremony setup**: run one script, no packaging/signing/technical
   know-how required.

This spec covers the **MVP vertical slice**. Everything else is captured in
`localfleet-mvp-deferred.md`.

## 2. Relationship to OpenMausBot (licensing)

OpenMausBot is Apache-2.0. LocalFleet is a **hybrid**: a new project that **lifts
and adapts specific Apache-2.0 modules** as seeds — the driver contracts, the
OpenAI-compatible and ACP driver patterns, and the container-computer lifecycle —
with attribution preserved in `third_party/NOTICE`. It is not a fork of the whole
app and not a strict clean-room rewrite.

The upstream clone is kept under `.research/OpenMausBot` **for reference only**
(git-ignored, its nested `.git` removed). No Composio integration is included or
planned.

## 3. Goals / Non-goals

### MVP goals
- Chat UI with bot sidebar, streamed replies, tool/activity chips, and inline
  Allow/Deny/answer permission cards.
- Node **harness** owning agent processes; HTTP commands + one SSE event stream;
  canonical `RuntimeEvent` normalization; per-thread NDJSON transcripts.
- **Two drivers**: `lmstudio` (OpenAI-compatible, local default + remote option)
  and `ghcp` (GitHub Copilot CLI over ACP with the `--additional-mcp-config`
  workaround for issue #3889).
- **One full-desktop Local VM** per bot (extended `trycua/xfce-cua`), all bots
  sharing one host volume; live viewer + take-over; agent hands via `cua-driver`
  MCP.
- **Basic routines**: time/interval-scheduled turns per bot.
- **Electron run shell**: background operation + system tray (Open / Exit),
  graceful shutdown with visible progress.
- **Setup script** for one-command install & run (no packaging, no signing).

### Non-goals (MVP)
- Composio / connected-apps (excluded entirely — not deferred).
- Cloud computers (Box/VPS), iOS app, phone/Android harness.
- Chief-of-Staff, channels/rooms, peer `ask_bot`, webhooks, team import,
  voice/TTS + call, screen-recorder→skill.
- Code signing, notarization, installers, auto-update.

## 4. Architecture

Three loopback processes:

```
Electron supervisor (tray, background, lifecycle)
   ├─ spawns/owns ─▶ Harness server (Node, 127.0.0.1:8799)
   │                    ├─ HTTP commands + SSE event stream
   │                    ├─ Provider registry ─▶ drivers: lmstudio, ghcp
   │                    ├─ Container manager ─▶ Docker/WSL2 desktop containers
   │                    ├─ Routine scheduler
   │                    └─ Store: SQLite + per-thread NDJSON transcripts
   └─ Open ─▶ default browser ─▶ React/Vite SPA  ◀─HTTP+SSE─▶ Harness
                                                   iframe ◀─── KasmVNC viewer
```

- The **web app holds no transports**: it POSTs typed commands and folds one SSE
  stream into a single reducer (OpenMausBot's proven shape).
- The **harness** normalizes every driver into ~12 canonical `RuntimeEvent`
  types and is the only owner of agent processes, permissions, and turns.
- The **Electron supervisor** provides background/tray/lifecycle and a native
  shutdown-progress window. The main chat UI opens in the user's default browser
  (per preference), so Electron is a thin shell, not a heavy desktop UI.

Turn flow: `UI → POST /threads/:id/turns → registry selects driver →
driver streams RuntimeEvents → SSE → UI reducer`.

## 5. Components & repo layout

`pnpm` monorepo, TypeScript (mirrors OpenMausBot so lifted modules drop in):

```
localfleet/
  server/
    index.ts                 # HTTP + SSE surface
    contracts.ts             # driver SPI (lifted + trimmed)
    harness/{registry,bus}.ts
    drivers/
      lmstudio.ts            # OpenAI-compatible (local default + remote)
      ghcp-acp.ts            # GitHub Copilot CLI over ACP
      native.ts             # NDJSON transcript helpers
      fake-driver.ts         # test double
    container-computer.ts    # desktop VM lifecycle (lifted + extended)
    computer-mcp.ts          # injects cua-driver MCP into a bot's process
    routines.ts              # scheduler
    store.ts / config.ts     # SQLite + config, write-only secrets
  src/                       # React/Vite SPA (chat shell, sidebar, computer panel, routines)
  supervisor/                # Electron main: tray, single-instance lock, shutdown window
  shared/                    # shared types
  docker/                    # Dockerfile for localfleet/xfce-desktop
  scripts/                   # setup.ps1 (Windows primary), setup.sh (others)
  third_party/NOTICE         # attribution for lifted Apache-2.0 code
  docs/superpowers/specs/    # this spec + deferred doc
```

## 6. LLM drivers

Both implement the small `ProviderDriver` / `ProviderAdapter` SPI. Capability
flags (`computerMcp`, `images`, `effortLevels`, `queueing`, …) gate exactly which
UI controls a bot is offered, so a bot is never told it has a tool its driver
cannot mount.

### 6.1 `lmstudio` (default engine)
- OpenAI-compatible chat-completions; base URL defaults to
  `http://127.0.0.1:1234/v1`; also accepts a **remote** OpenAI-compatible base
  URL + API key (write-only).
- Transcript-replay; live model catalog from `/models`; token-level
  `content.delta`; provides `generateText` for titles/summaries.
- **Computer-use**: API drivers don't natively mount MCP. MVP is **chat-first**.
  An **optional OpenAI tool-calling bridge** exposes the container's
  screenshot/click/type as function tools behind `capabilities.computerMcp` so
  tool-capable local models can drive the desktop when enabled.

### 6.2 `ghcp` (GitHub Copilot)
- ACP driver spawning `copilot` per bot instance; streams ACP events → canonical
  events; renders Copilot's model catalog in the picker.
- **Issue #3889 workaround**: per-session stdio MCP servers are accepted but not
  connected, so computer/peer MCP servers are injected via
  **`--additional-mcp-config=<json>`** at process spawn.
- Uses the user's GitHub Copilot org allowance (subscription billing label).
- **Computer-use is MCP-native** here, so the desktop works out of the box.

## 7. Desktop Local VM + shared filesystem

- **Image** `localfleet/xfce-desktop`, built from pinned `trycua/xfce-cua` (full
  XFCE: file manager, terminal) **plus** an editor, a browser, and common CLI
  tools added in `docker/Dockerfile`.
- **Topology**: **one container per bot** (isolation + own live screen), all
  bind-mounting **one shared host volume** `~/.localfleet/fleet-workspace`:
  - `/workspace` — shared, all bots read/write.
  - `/workspace/bots/<botId>` — the bot's own subfolder.
  - Collaboration = exchanging real paths (e.g. `/workspace/shared/report.md`).
- **Human view**: each container's KasmVNC web viewer embeds as an iframe in the
  Computer panel + "Open desktop" in a new tab. **Take-over** consults a loopback
  who-is-driving control that pauses the bot's hands mid-turn.
- **Agent hands**: `cua-driver mcp` inside the container, exposed as stdio MCP,
  injected into the bot's process.
- **Lifecycle**: lazy start on first computer use; idle-shutdown lease; resource
  caps (mem/cpu/pids/shm). Windows runtime = Docker Desktop / WSL2. Containers
  only — no host-desktop control, which removes all macOS TCC/host-permission
  complexity.

## 8. Permissions & approvals

Shell commands, file edits, and questions surface as inline **Allow / Deny /
answer** cards driven by `request.opened` / `request.resolved` events. Fail-closed
default: no answerer → treated as deny. `allowed-once` grants only the asked
action; broadening ("always allow") is a separate explicit step.

## 9. Routines (basic)

- Create from chat (natural language) → stored per bot in SQLite → scheduler runs
  once or on an interval / weekday set and enqueues a turn on the bot's thread.
- Results post back into the transcript and raise a notification event.
- **Webhooks are deferred**; MVP is time-scheduled only.

## 10. Persistence & security

- `~/.localfleet/`: `config.json` (bots, engines; **secrets write-only** — the UI
  only ever sees "configured" flags), `store.sqlite`, `threads/<id>.ndjson`,
  `fleet-workspace/` (shared volume).
- Loopback-only binding; nothing leaves the machine.
- OWASP-aware HTTP surface: engine base URLs are the only user-supplied fetch
  targets; validate/allowlist to avoid SSRF; caution with prompt-injection in
  tool output; container resource caps.

## 11. Electron run shell, background & graceful shutdown

- **Background + tray**: launching LocalFleet starts the Electron supervisor,
  which spawns the harness and lives in the **system tray** with **no window**.
- **Tray menu**: **Open** → open the running app in the default browser (reuses
  the single running instance via a single-instance lock; never double-starts).
  **Exit** → graceful shutdown.
- **Graceful shutdown with progress**: Exit shows a small **native Electron
  progress window** streaming steps — *stopping bot turns → stopping containers →
  flushing store → done* — then quits. Tray tooltip + a notification mirror
  progress when no window is open.
- **No packaging/signing**. Distribution is a **setup script**:
  - `scripts/setup.ps1` (Windows, primary): checks Node/pnpm + Docker, installs
    deps, builds, and starts the Electron supervisor.
  - `scripts/setup.sh` (macOS/Linux): same, for parity.
  - Run in dev via `pnpm dev` (harness + Vite) and `pnpm start` (supervisor).

## 12. Error handling

- Unknown/failed drivers downgrade to an **unavailable** shadow snapshot rather
  than crashing the fleet (registry rule from the SPI).
- Missing prerequisites (Docker not running, `copilot` not installed, LM Studio
  unreachable) surface as **setup** errors with actionable guidance, not retries.
- Turn failures classify into retry-worthy vs. terminal; the UI shows retry state.

## 13. Testing

Vitest, mirroring OpenMausBot:
- Driver contract tests via `fake-driver` + a fake `copilot` ACP CLI and a fake
  OpenAI-compatible endpoint.
- Harness API + SSE tests (turn lifecycle, permission cards).
- Container-manager tests against a mocked container runtime.
- Routine-scheduler tests (interval/weekday firing).
- Supervisor shutdown-sequence test (ordered cleanup, progress events).

## 14. Milestones (implementation order — detailed in the plan)

1. Monorepo scaffold + contracts + harness skeleton (HTTP+SSE) + store.
2. `lmstudio` driver end-to-end chat in the web UI.
3. Chat UI parity: sidebar, transcript, streaming, permission cards.
4. `ghcp` ACP driver + `--additional-mcp-config`.
5. Desktop VM: image build, per-bot container + shared volume, viewer, hands.
6. Computer-use on `ghcp`; optional tool-bridge for `lmstudio`.
7. Basic routines.
8. Electron supervisor: tray, background, graceful shutdown window.
9. Setup scripts + docs.

## 15. Open risks

- Local-model tool-calling reliability for computer-use (mitigated by
  GHCP-first, LMStudio chat-first).
- Docker-on-Windows/WSL2 pathing for the shared bind mount.
- Copilot CLI ACP surface stability / the #3889 workaround changing upstream.
