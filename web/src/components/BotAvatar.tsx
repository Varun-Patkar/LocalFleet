// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
import type { RuntimeEvent } from "@localfleet/shared";

export type BotVisualState = "idle" | "switching" | "thinking" | "working" | "success" | "error" | "unread";

export function deriveBotVisualState(
  events: RuntimeEvent[],
  isActive: boolean,
  isUnread: boolean,
): BotVisualState {
  if (events.some((e) => e.type === "runtime.error")) return "error";
  if (!isActive && isUnread) return "unread";

  const lastTurnIdx = findLastIndex(events, (e) => e.type === "turn.started");
  if (lastTurnIdx >= 0) {
    const afterTurn = events.slice(lastTurnIdx);
    if (afterTurn.some((e) => e.type === "turn.completed" && (e as any).ok)) return "success";
    if (afterTurn.some((e) => e.type === "item.started")) return "working";
    return "thinking";
  }

  if (events.some((e) => e.type === "session.started")) return "switching";
  return "idle";
}

function findLastIndex<T>(arr: T[], pred: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

export interface BotAvatarProps {
  name: string;
  state: BotVisualState;
  size?: number;
}

export function BotAvatar({ name, state, size = 36 }: BotAvatarProps) {
  return (
    <div
      className="bot-avatar"
      data-state={state}
      style={{ width: size, height: size }}
      aria-label={name}
      role="img"
    >
      <svg viewBox="0 0 36 36" className="bot-avatar__svg" aria-hidden="true">
        <circle cx="18" cy="18" r="15" className="bot-avatar__face" />
        <circle cx="13" cy="16" r="2.2" className="bot-avatar__eye" />
        <circle cx="23" cy="16" r="2.2" className="bot-avatar__eye" />
        <path d="M13 23 Q18 27 23 23" className="bot-avatar__mouth" />
        <line x1="18" y1="1" x2="18" y2="5" className="bot-avatar__antenna" />
        <circle cx="18" cy="1" r="1.5" className="bot-avatar__antenna-tip" />
      </svg>
      <span className="bot-avatar__motion" />
    </div>
  );
}
