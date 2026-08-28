import type { RuntimeEvent } from "@localfleet/shared";
import { respondToRequest } from "../api.ts";
import { PermissionCard, type PermissionRequest } from "./PermissionCard.tsx";

export interface ThreadProps {
  botId: string;
  events: RuntimeEvent[];
}

// A rendered transcript row: an assistant bubble, a tool activity chip, or an
// open permission/question request awaiting a decision.
type Row =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; title: string }
  | { kind: "request"; id: string; req: PermissionRequest };

// Fold the canonical event stream into ordered rows, accumulating
// assistant_text deltas into the current assistant bubble.
function toRows(events: RuntimeEvent[]): Row[] {
  const rows: Row[] = [];
  let current: { kind: "assistant"; id: string; text: string } | null = null;
  const resolved = new Set<string>();

  for (const e of events) {
    if (e.type === "request.resolved" && e.requestId) resolved.add(e.requestId);
  }

  for (const e of events) {
    switch (e.type) {
      case "turn.started":
        current = null;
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
      case "content.delta":
        if (e.streamKind === "assistant_text") {
          if (!current) {
            current = { kind: "assistant", id: e.itemId ?? e.eventId, text: "" };
            rows.push(current);
          }
          current.text += e.delta;
        }
        break;
      case "item.completed":
        if (e.itemType === "user_text") {
          current = null;
          rows.push({ kind: "user", id: e.itemId ?? e.eventId, text: e.text });
          break;
        }
        if (e.itemType === "assistant_text") {
          if (current) current.text = e.text;
          else rows.push({ kind: "assistant", id: e.itemId ?? e.eventId, text: e.text });
          current = null;
        }
        break;
      default:
        break;
    }
  }
  return rows;
}

export function Thread({ botId, events }: ThreadProps) {
  const rows = toRows(events);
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
        ) : (
          <div key={`${row.id}-${i}`} className={`bubble-row ${row.kind}`}>
            <div className={`bubble ${row.kind}`}>{row.text}</div>
          </div>
        ),
      )}
    </div>
  );
}
