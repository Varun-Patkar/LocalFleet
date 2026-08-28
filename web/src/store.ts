import { create } from "zustand";
import type { RuntimeEvent } from "@localfleet/shared";
import type { Bot } from "./api.ts";
import { getThread } from "./api.ts";

const ACTIVE_BOT_KEY = "localfleet.activeBot";

function readActiveBot(): string | null {
  try {
    return localStorage.getItem(ACTIVE_BOT_KEY);
  } catch {
    return null;
  }
}

export function mergeEvents(existing: RuntimeEvent[], incoming: RuntimeEvent[]): RuntimeEvent[] {
  const byId = new Map<string, RuntimeEvent>();
  for (const event of [...existing, ...incoming]) byId.set(event.eventId, event);
  return [...byId.values()].sort(
    (left, right) => left.createdAt.localeCompare(right.createdAt) || left.eventId.localeCompare(right.eventId),
  );
}

// ── pure reducer ─────────────────────────────────────────────────────────
// Accumulates streamed assistant text per thread into a plain string map.
export interface ReduceState {
  threads: Record<string, string>;
}

export function reduce(state: ReduceState, event: RuntimeEvent): ReduceState {
  switch (event.type) {
    case "content.delta": {
      if (event.streamKind !== "assistant_text") return state;
      const prev = state.threads[event.threadId] ?? "";
      return { ...state, threads: { ...state.threads, [event.threadId]: prev + event.delta } };
    }
    case "item.completed": {
      if (event.itemType !== "assistant_text") return state;
      return { ...state, threads: { ...state.threads, [event.threadId]: event.text } };
    }
    case "turn.started": {
      if (state.threads[event.threadId] !== undefined) return state;
      return { ...state, threads: { ...state.threads, [event.threadId]: "" } };
    }
    default:
      return state;
  }
}

// ── zustand store ────────────────────────────────────────────────────────
export interface FleetState {
  bots: Bot[];
  threads: Record<string, RuntimeEvent[]>;
  streaming: Record<string, string>;
  activeBot: string | null;
  setBots(bots: Bot[]): void;
  applyEvent(e: RuntimeEvent): void;
  selectBot(botId: string | null): Promise<void>;
  loadThread(botId: string): Promise<void>;
  connectSSE(): () => void;
}

export const useFleetStore = create<FleetState>((set, get) => ({
  bots: [],
  threads: {},
  streaming: {},
  activeBot: readActiveBot(),
  setBots: (bots) => set({ bots }),
  applyEvent: (e) =>
    set((state) => {
      const events = mergeEvents(state.threads[e.threadId] ?? [], [e]);
      const streaming = reduce({ threads: state.streaming }, e).threads;
      return { threads: { ...state.threads, [e.threadId]: events }, streaming };
    }),
  selectBot: async (botId) => {
    if (botId) localStorage.setItem(ACTIVE_BOT_KEY, botId);
    else localStorage.removeItem(ACTIVE_BOT_KEY);
    set({ activeBot: botId });
    if (botId) await get().loadThread(botId);
  },
  loadThread: async (botId) => {
    const history = await getThread(botId);
    set((state) => ({
      threads: {
        ...state.threads,
        [botId]: mergeEvents(state.threads[botId] ?? [], history),
      },
    }));
  },
  connectSSE: () => {
    const source = new EventSource("/events");
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as RuntimeEvent;
      get().applyEvent(event);
    };
    return () => source.close();
  },
}));
