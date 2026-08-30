import { create } from "zustand";
import type { RuntimeEvent, EngineDescription } from "@localfleet/shared";
import type { Bot, BotPatch, CreateBotInput, PublicConfig } from "./api.ts";
import {
  getThread, listEngines, getConfig,
  createBot as apiCreateBot,
  patchBot as apiPatchBot, deleteBot as apiDeleteBot, duplicateBot as apiDuplicateBot,
} from "./api.ts";

const ACTIVE_BOT_KEY = "localfleet.activeBot";
let setupGeneration = 0;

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

export function sortBots(bots: Bot[]): Bot[] {
  return bots
    .filter((b) => !b.hidden)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.createdAt.localeCompare(b.createdAt));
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
  engines: EngineDescription[];
  config: PublicConfig | null;
  settingsOpen: boolean;
  settingsSection: string | null;
  onboardingVisible: boolean;
  setupError: string | null;
  setBots(bots: Bot[]): void;
  applyEvent(e: RuntimeEvent): void;
  selectBot(botId: string | null): Promise<void>;
  loadThread(botId: string): Promise<void>;
  connectSSE(): () => void;
  loadSetup(options?: { showOnboarding?: boolean }): Promise<boolean>;
  openSettings(section?: string): void;
  closeSettings(): void;
  dismissOnboarding(): void;
  showOnboarding(): void;
  createBotAction(input: CreateBotInput): Promise<Bot>;
  patchBotAction(id: string, patch: BotPatch): Promise<Bot>;
  deleteBotAction(id: string): Promise<void>;
  duplicateBotAction(id: string): Promise<Bot>;
}

export const useFleetStore = create<FleetState>((set, get) => ({
  bots: [],
  threads: {},
  streaming: {},
  activeBot: readActiveBot(),
  engines: [],
  config: null,
  settingsOpen: false,
  settingsSection: null,
  onboardingVisible: false,
  setupError: null,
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
  loadSetup: async (options) => {
    const generation = ++setupGeneration;
    try {
      const [engines, config] = await Promise.all([listEngines(), getConfig()]);
      if (generation !== setupGeneration) return true;
      const dismissed = !!localStorage.getItem("localfleet.onboardingDismissed");
      const someAvailable = engines.some((e) => e.state === "available");
      const wanted = !someAvailable || !dismissed;
      // Settings and onboarding are mutually exclusive surfaces: a background
      // refresh must never stack onboarding on top of open Settings.
      set((state) => ({
        engines,
        config,
        setupError: null,
        onboardingVisible: options?.showOnboarding === false ? false : wanted && !state.settingsOpen,
      }));
      return true;
    } catch (e: unknown) {
      if (generation !== setupGeneration) return false;
      set((state) => ({
        setupError: e instanceof Error ? e.message : String(e),
        onboardingVisible: options?.showOnboarding === false ? false : !state.settingsOpen,
      }));
      return false;
    }
  },
  openSettings: (section) => set({ settingsOpen: true, settingsSection: section ?? null, onboardingVisible: false }),
  closeSettings: () => set({ settingsOpen: false, settingsSection: null }),
  dismissOnboarding: () => {
    if (get().engines.some((e) => e.state === "available")) {
      localStorage.setItem("localfleet.onboardingDismissed", "true");
      set({ onboardingVisible: false });
    }
  },
  showOnboarding: () => set({ onboardingVisible: true, settingsOpen: false, settingsSection: null }),
  createBotAction: async (input) => {
    const bot = await apiCreateBot(input);
    set((state) => ({ bots: [...state.bots, bot] }));
    return bot;
  },
  patchBotAction: async (id, patch) => {
    const updated = await apiPatchBot(id, patch);
    set((state) => ({ bots: state.bots.map((b) => (b.id === id ? updated : b)) }));
    return updated;
  },
  deleteBotAction: async (id) => {
    await apiDeleteBot(id);
    const wasActive = get().activeBot === id;
    set((state) => ({
      bots: state.bots.filter((b) => b.id !== id),
      activeBot: state.activeBot === id ? null : state.activeBot,
    }));
    if (wasActive) localStorage.removeItem(ACTIVE_BOT_KEY);
  },
  duplicateBotAction: async (id) => {
    const newBot = await apiDuplicateBot(id);
    set((state) => ({ bots: [...state.bots, newBot] }));
    return newBot;
  },
}));
