import type { RoutineProposalEventDetails, RuntimeEvent } from "@localfleet/shared";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { decideRoutineProposal, respondToRequest } from "../api.ts";
import { PermissionCard, type PermissionRequest } from "./PermissionCard.tsx";
import { RoutineProposalCard } from "./RoutineProposalCard.tsx";
import { useFleetStore } from "../store.ts";

export interface ThreadProps {
  botId: string;
  events: RuntimeEvent[];
}

function isAbsoluteHttpUrl(href: string | undefined): href is string {
  if (!href || !/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// A rendered transcript row: an assistant bubble, a tool activity chip, or an
// open permission/question request awaiting a decision.
type Row =
  | { kind: "user"; id: string; text: string; attachments?: Array<{ id: string; mimeType: string }> }
  | { kind: "assistant"; id: string; text: string; transport?: "acp" | "cli" }
  | { kind: "tool"; id: string; title: string }
  | { kind: "request"; id: string; req: PermissionRequest }
  | { kind: "proposal"; id: string; proposal: RoutineProposalEventDetails };

// Fold the canonical event stream into ordered rows, accumulating
// assistant_text deltas into the current assistant bubble. `streamingRowId`
// names the one assistant row still receiving deltas, if any.
export function toRows(events: RuntimeEvent[]): {
  rows: Row[];
  streamingRowId: string | null;
  awaitingAssistant: boolean;
} {
  const rows: Row[] = [];
  let current: { kind: "assistant"; id: string; text: string; transport?: "acp" | "cli" } | null = null;
  let turnOpen = false;
  let assistantContentSeen = false;
  let currentTransport: "acp" | "cli" | undefined;
  const resolved = new Set<string>();
  const latestProposals = new Map<string, RoutineProposalEventDetails>();
  const renderedProposals = new Set<string>();

  for (const e of events) {
    if (e.type === "request.resolved" && e.requestId) resolved.add(e.requestId);
    if (e.type === "routine.proposed" || e.type === "routine.proposal.resolved") {
      latestProposals.set(e.proposal.id, e.proposal);
    }
  }

  for (const e of events) {
    switch (e.type) {
      case "turn.started":
        current = null;
        turnOpen = true;
        assistantContentSeen = false;
        currentTransport = undefined;
        break;
      case "turn.transport":
        currentTransport = e.transport;
        break;
      case "turn.completed":
        turnOpen = false;
        break;
      case "runtime.error":
        current = null;
        turnOpen = false;
        break;
      case "item.started":
        if (e.itemType === "tool") {
          current = null;
          rows.push({ kind: "tool", id: e.eventId, title: e.title ?? "Tool" });
        }
        break;
      case "request.opened":
        if (e.requestId && !resolved.has(e.requestId)) {
          current = null;
          rows.push({
            kind: "request",
            id: e.requestId,
            req: {
              requestId: e.requestId,
              requestType: e.requestType,
              tool: e.tool,
              summary: e.summary,
              choices: e.choices,
            },
          });
        }
        break;
      case "routine.proposed":
      case "routine.proposal.resolved":
        if (!renderedProposals.has(e.proposal.id)) {
          current = null;
          renderedProposals.add(e.proposal.id);
          rows.push({
            kind: "proposal",
            id: e.proposal.id,
            proposal: latestProposals.get(e.proposal.id) ?? e.proposal,
          });
        }
        break;
      case "content.delta":
        if (e.streamKind === "assistant_text") {
          if (!current) {
            current = { kind: "assistant", id: e.itemId ?? e.eventId, text: "", transport: currentTransport };
            rows.push(current);
          }
          current.text += e.delta;
          if (current.text.length > 0) assistantContentSeen = true;
        }
        break;
      case "item.completed":
        if (e.itemType === "user_text") {
          current = null;
          rows.push({ kind: "user", id: e.itemId ?? e.eventId, text: e.text, ...(e.attachments ? { attachments: e.attachments } : {}) });
          break;
        }
        if (e.itemType === "assistant_text") {
          assistantContentSeen = true;
          if (current) current.text = e.text;
          else rows.push({ kind: "assistant", id: e.itemId ?? e.eventId, text: e.text, transport: currentTransport });
          current = null;
        }
        break;
      default:
        break;
    }
  }
  return {
    rows,
    streamingRowId: turnOpen && current ? current.id : null,
    awaitingAssistant: turnOpen && !assistantContentSeen,
  };
}

/** True while a turn is open (started, not yet completed) — the composer uses
 * this to switch Enter into steer/queue while the model is generating. */
export function isThreadGenerating(events: RuntimeEvent[]): boolean {
  let turnOpen = false;
  for (const e of events) {
    if (e.type === "turn.started") turnOpen = true;
    else if (e.type === "turn.completed" || e.type === "runtime.error") turnOpen = false;
  }
  return turnOpen;
}

export function Thread({ botId, events }: ThreadProps) {
  const { rows, streamingRowId, awaitingAssistant } = toRows(events);
  return (
    <div className="thread">
      {rows.map((row, i) =>
        row.kind === "tool" ? (
          <div key={`${row.id}-${i}`} className="chip-row">
            <span className="chip">{row.title}</span>
          </div>
        ) : row.kind === "request" ? (
          <PermissionCard
            key={`${row.id}-${i}`}
            req={row.req}
            onDecide={(requestId, decision) => {
              void respondToRequest(botId, requestId, decision);
            }}
          />
        ) : row.kind === "proposal" ? (
          <RoutineProposalCard
            key={`${row.id}-${i}`}
            proposal={row.proposal}
            onDecide={async (decision) => {
              const result = await decideRoutineProposal(botId, row.proposal.id, decision);
              useFleetStore.getState().applyEvent(result.event);
              return result.proposal;
            }}
          />
        ) : (
          <div key={`${row.id}-${i}`} className={`bubble-row ${row.kind}`}>
            <div className={`bubble ${row.kind}`}>
              {row.kind === "assistant" ? (
                <div
                  className={`bubble-text markdown${row.id === streamingRowId ? " markdown--streaming" : ""}`}
                >
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      a: ({ node, href, children, ...props }) => {
                        void node;
                        if (!isAbsoluteHttpUrl(href)) return <span>{children}</span>;
                        return (
                          <a
                            href={href}
                            {...props}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            {children}
                          </a>
                        );
                      },
                      img: ({ node, alt }) => {
                        void node;
                        return (
                          <span className="markdown-image-placeholder">
                            {alt ? `[Image: ${alt}]` : "[Image]"}
                          </span>
                        );
                      },
                    }}
                  >
                    {row.text}
                  </ReactMarkdown>
                  {row.id === streamingRowId && (
                    <span
                      className="streaming-caret"
                      role="status"
                      aria-label="Streaming response"
                      data-testid="streaming-caret"
                    >
                      <span className="visually-hidden">Streaming response</span>
                    </span>
                  )}
                  {row.kind === "assistant" && row.transport ? (
                    <span
                      className={`transport-badge transport-${row.transport}`}
                      title={
                        row.transport === "acp"
                          ? "Delivered over the ACP session (the #3889 workaround is active)"
                          : "Delivered via the stateless `copilot -p` fallback — ACP workaround inactive"
                      }
                    >
                      {row.transport === "acp" ? "ACP" : "-p fallback"}
                    </span>
                  ) : null}
                </div>
              ) : (
                <span className="bubble-text">
                  {row.kind === "user" && row.attachments && row.attachments.length > 0 ? (
                    <span className="bubble-attachments">
                      {row.attachments.map((a) => (
                        <img
                          key={a.id}
                          className="bubble-attachment"
                          src={`/attachments/${a.id}`}
                          alt="attachment"
                        />
                      ))}
                    </span>
                  ) : null}
                  {row.text}
                </span>
              )}
            </div>
          </div>
        ),
      )}
      {awaitingAssistant && (
        <div className="bubble-row assistant">
          <div className="bubble assistant typing-bubble">
            <span className="typing-indicator" role="status" aria-label="Assistant is typing">
              <span className="typing-dot" aria-hidden="true" />
              <span className="typing-dot" aria-hidden="true" />
              <span className="typing-dot" aria-hidden="true" />
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
