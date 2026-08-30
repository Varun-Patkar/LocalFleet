// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.

import type { DriverKind, InstanceId, ThreadId, TurnId } from "./contracts.ts";

// ── canonical runtime events ───────────────────────────────────────────
// Subset of upstream's ProviderRuntimeEvent union — the ~12 types the
// recipe starts with, sharing one base. `raw` carries the native protocol
// message when a consumer needs to see behind the normalization.
export interface RuntimeEventBase {
  eventId: string;
  provider: DriverKind;
  providerInstanceId?: InstanceId;
  threadId: ThreadId;
  createdAt: string;
  turnId?: TurnId;
  itemId?: string;
  requestId?: string;
  raw?: { source: string; payload: unknown };
}

export interface RoutineProposalEventDetails {
  id: string;
  botId: string;
  operation: "create" | "update" | "delete";
  targetRoutineId?: string;
  prompt?: string;
  intervalMs?: number;
  reason?: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  decidedAt?: string;
}

export type RuntimeEvent = RuntimeEventBase &
  (
    | { type: "session.started"; sessionId: string | null; model?: string | null }
    | { type: "session.exited"; reason?: string }
    // How a ghcp turn reached the model: "acp" is the #3889 workaround (live
    // session over --acp); "cli" is the stateless `copilot -p` fallback.
    | { type: "turn.transport"; transport: "acp" | "cli" }
    | { type: "turn.started" }
    | {
        type: "turn.retrying";
        /** 1-based: the retry about to be launched (1 = first relaunch). */
        attempt: number;
        delayMs: number;
        /** Why this failure was judged retry-worthy (classifyError's reason). */
        reason: string;
      }
    | {
        type: "turn.completed";
        ok: boolean;
        stopReason?: string | null;
        cost?: number | null;
        denials?: string[];
        /** THIS turn's token total, as the provider reports it at the end.
         * The one figure the harness accumulates — thread.token-usage.updated
         * is a live indicator whose meaning differs per driver (a per-call
         * delta, a thread total, a per-step figure) and must never be summed. */
        usage?: { input: number; output: number };
      }
    | { type: "item.started"; itemType: "tool" | "reasoning"; title?: string }
    | { type: "item.updated"; itemType: "tool" | "reasoning"; tokens?: number | null }
    | { type: "item.completed"; itemType: "tool"; ok: boolean }
    | {
        type: "item.completed";
        itemType: "user_text";
        text: string;
        /** Images the user attached to this message, stored as blobs and
         * fetched by id from the server; absent for text-only messages. */
        attachments?: Array<{ id: string; mimeType: string }>;
      }
    | { type: "item.completed"; itemType: "assistant_text"; text: string }
    | { type: "content.delta"; streamKind: "assistant_text" | "reasoning_text"; delta: string }
    | {
        type: "request.opened";
        requestType: "permission" | "question";
        tool: string;
        summary: string;
        choices?: string[];
        approvalScope?: "local-computer";
      }
    | {
        type: "request.resolved";
        behavior: "allow" | "deny" | "answer";
        /** who decided: a person, auto mode, the ask's own timeout, the
         * harness (turn ended / settings changed), or nobody — the answerer
         * was already gone and the action never ran */
        source: "user" | "auto" | "timeout" | "system" | "unavailable" | "peer";
        approvalScope?: "local-computer";
      }
    | { type: "routine.proposed"; proposal: RoutineProposalEventDetails }
    | {
        type: "routine.proposal.resolved";
        proposal: RoutineProposalEventDetails & { status: "approved" | "rejected"; decidedAt: string };
      }
    | { type: "thread.token-usage.updated"; input: number; output: number }
    // `setup: true` marks a failure the user fixes by installing or
    // configuring something, not by retrying — the UI offers setup instead.
    | { type: "runtime.error"; message: string; setup?: boolean }
  );

export type RuntimeEventListener = (event: RuntimeEvent) => void;

let eventCounter = 0;
export const newEventId = () => `ev-${Date.now().toString(36)}-${(eventCounter++).toString(36)}`;
export const newId = () => crypto.randomUUID();
