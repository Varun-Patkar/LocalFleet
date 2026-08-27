import type { RuntimeEvent } from "@localfleet/shared";

export interface ThreadProps {
  events: RuntimeEvent[];
}

// A rendered transcript row: an assistant bubble or a tool activity chip.
type Row =
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; title: string };

// Fold the canonical event stream into ordered rows, accumulating
// assistant_text deltas into the current assistant bubble.
function toRows(events: RuntimeEvent[]): Row[] {
  const rows: Row[] = [];
  let current: { kind: "assistant"; id: string; text: string } | null = null;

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

export function Thread({ events }: ThreadProps) {
  const rows = toRows(events);
  return (
    <div className="thread">
      {rows.map((row, i) =>
        row.kind === "tool" ? (
          <div key={`${row.id}-${i}`} className="chip-row">
            <span className="chip">{row.title}</span>
          </div>
        ) : (
          <div key={`${row.id}-${i}`} className={`bubble-row ${row.kind}`}>
            <div className={`bubble ${row.kind}`}>{row.text}</div>
          </div>
        ),
      )}
    </div>
  );
}
