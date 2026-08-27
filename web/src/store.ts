import { create } from "zustand";
import type { RuntimeEvent } from "@localfleet/shared";
import type { Bot } from "./api.ts";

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
  setBots(bots: Bot[]): void;
  applyEvent(e: RuntimeEvent): void;
  connectSSE(): () => void;
}

export const useFleetStore = create<FleetState>((set, get) => ({
  bots: [],
  threads: {},
  streaming: {},
  setBots: (bots) => set({ bots }),
  applyEvent: (e) =>
    set((state) => {
      const events = [...(state.threads[e.threadId] ?? []), e];
      const streaming = reduce({ threads: state.streaming }, e).threads;
      return { threads: { ...state.threads, [e.threadId]: events }, streaming };
    }),
  connectSSE: () => {
    const source = new EventSource("/events");
    source.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as RuntimeEvent;
      get().applyEvent(event);
    };
    return () => source.close();
  },
}));
