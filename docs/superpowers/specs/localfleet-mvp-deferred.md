# LocalFleet — Deferred to future specs

Date: 2026-08-27
These are intentionally **out of the MVP** (see `2026-08-27-localfleet-mvp-design.md`).
Each becomes its own spec → plan → implementation cycle later. Ordered roughly by
likely priority.

> Note: **Composio / connected-apps is NOT here** — it is excluded from LocalFleet
> entirely by decision, not merely deferred. Bots authenticate to services by
> logging in inside their own desktop VM instead.

## Multi-agent orchestration
- **Chief of Staff**: a trusted bot whose system prompt carries the live roster;
  delegates via `list_bots` / `ask_bot`. (Reference: OpenMausBot `chief-of-staff.ts`.)
- **Peer-agent comms**: `agents` MCP proxy (`list_bots` / `ask_bot`) routed through
  the harness, which owns turns, permissions, and recursion limits.
  (Reference: `agents-proxy.ts`, `delegations.ts`, `peer-approval.ts`.)
- **Channels / rooms**: Work/Personal/project contexts, each with its own
  transcript, shared instructions, working folder, responder rules, and editable
  roster. (Reference: `room-cwd.ts`, `member-turn.ts`, `section-context.ts`.)

## Automation
- **Webhook triggers**: loopback receiver (e.g. `127.0.0.1:8800`) with bearer
  secret, reusing the routine executor. (Reference: `webhooks.ts`,
  `webhook-ingress.ts`.)
- **Team import**: install a whole team (bots + Chief + channels + routines) from
  one Markdown file with YAML frontmatter. (Reference: `team-manifest.ts`,
  `team-library.ts`.)

## Interaction
- **Voice / TTS + call mode**: read replies aloud; "call" a bot for a spoken,
  narrated, approval-out-loud conversation ("just start speaking" init). Bring
  your own TTS key. (Reference: `server/tts/`.)
- **Screen-recorder → skill**: record a screen workflow and turn it into a
  reusable skill available to all bots. (Reference: Microsoft skill-recorder;
  OpenMausBot electron recorder.) Marked P1 by the user.

## Computers
- **Phone / Android USB harness**: control a physical Android over authorized USB
  debugging. (Reference: `skills/phone-harness`, `drivers/phone-proxy.ts`.)
- **Cloud computers (Box / VPS)**: remote Linux desktops. (Reference:
  `remote-computer.ts`, `vps-computer.ts`, `boxagent.ts`.)
- **Host-desktop control**: let a bot drive the user's actual machine (macOS/Linux
  with the platform safety boundaries). (Reference: `local-computer.ts`,
  cua-driver embedding rules.)

## Packaging & platforms
- **Full Electron desktop UI** (chat in-app instead of default browser), native
  notifications, dictation from the composer mic.
- **Installers, code signing, notarization, auto-update** (macOS DMG, Windows
  installer, Linux .deb/AppImage).
- **iOS app** and mobile connectivity.

## LLM providers
- Additional CLIs/engines (Claude, Codex, Gemini, etc.) — trivial to add given
  the one-file driver SPI, but out of MVP scope which is LM Studio + Copilot.
