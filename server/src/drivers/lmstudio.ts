// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
//
// OpenAI-compatible driver for LM Studio's local server (and any endpoint
// speaking the chat-completions shape). The harness folds thread history and
// replays it as the transcript each turn; we emit token-level content.delta
// events and provide generateText for one-shot calls.
import {
  newEventId,
  newId,
  type DriverCreateInput,
  type ModelCatalog,
  type ProviderAdapter,
  type ProviderDriver,
  type ProviderInstance,
  type ProviderSnapshot,
  type RuntimeEvent,
  type RuntimeEventListener,
  type SendTurnInput,
  type ThreadId,
  type TurnStartResult,
} from "@localfleet/shared";

const DRIVER_KIND = "lmstudio";
const DEFAULT_URL = "http://127.0.0.1:1234/v1";

const DEFAULT_MODELS: ModelCatalog = {
  default: "local-model",
  options: [{ id: "local-model", label: "Local model" }],
};

export interface LmStudioConfig {
  url: string;
  apiKeyEnv?: string;
  apiKey?: string;
}

function decodeConfig(raw: unknown): LmStudioConfig {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    url:
      typeof o.url === "string" && o.url ? o.url.replace(/\/+$/, "") : DEFAULT_URL,
    apiKeyEnv: typeof o.apiKeyEnv === "string" && o.apiKeyEnv ? o.apiKeyEnv : undefined,
    apiKey: typeof o.apiKey === "string" && o.apiKey ? o.apiKey : undefined,
  };
}

interface CompleteResult {
  text: string;
  usage: { input: number; output: number } | null;
}

export const lmstudioDriver: ProviderDriver<LmStudioConfig> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "LM Studio",
    supportsMultipleInstances: true,
    access: "custom",
  },
  install: {
    docsUrl: "https://lmstudio.ai/",
  },
  decodeConfig,
  defaultConfig: () => decodeConfig({}),
  models: DEFAULT_MODELS,

  async create(input: DriverCreateInput<LmStudioConfig>): Promise<ProviderInstance> {
    const config = input.config;
    const url = (config.url || DEFAULT_URL).replace(/\/+$/, "");
    const apiKey =
      config.apiKey ??
      (config.apiKeyEnv ? input.environment[config.apiKeyEnv] : undefined) ??
      (config.apiKeyEnv ? process.env[config.apiKeyEnv] : undefined) ??
      "";

    const listeners = new Set<RuntimeEventListener>();
    const active = new Map<ThreadId, { abort: AbortController; turnId: string }>();
    let catalog = DEFAULT_MODELS;

    const authHeaders = (): Record<string, string> =>
      apiKey ? { authorization: `Bearer ${apiKey}` } : {};

    const emit = (event: RuntimeEvent): void => {
      for (const listener of [...listeners]) listener(event);
    };
    const base = (threadId: ThreadId, turnId: string) => ({
      eventId: newEventId(),
      provider: DRIVER_KIND,
      threadId,
      turnId,
      createdAt: new Date().toISOString(),
    });

    const complete = async (
      messages: Array<{ role: string; content: string }>,
      model: string,
      opts: { stream: boolean; signal?: AbortSignal; onDelta?: (d: string) => void },
    ): Promise<CompleteResult> => {
      const res = await fetch(`${url}/chat/completions`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ model, messages, stream: opts.stream }),
        signal: opts.signal ?? AbortSignal.timeout(120_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`upstream HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
      }
      if (!opts.stream) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: unknown } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = json.choices?.[0]?.message?.content;
        return {
          text: typeof content === "string" ? content : "",
          usage: json.usage
            ? { input: json.usage.prompt_tokens ?? 0, output: json.usage.completion_tokens ?? 0 }
            : null,
        };
      }
      let text = "";
      let usage: { input: number; output: number } | null = null;
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let chunk: {
            choices?: Array<{ delta?: { content?: unknown } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          try {
            chunk = JSON.parse(data);
          } catch {
            continue;
          }
          const delta = chunk.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) {
            text += delta;
            opts.onDelta?.(delta);
          }
          if (chunk.usage) {
            usage = {
              input: chunk.usage.prompt_tokens ?? 0,
              output: chunk.usage.completion_tokens ?? 0,
            };
          }
        }
      }
      return { text, usage };
    };

    const fetchModels = async (): Promise<void> => {
      try {
        const res = await fetch(`${url}/models`, {
          headers: authHeaders(),
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) return;
        const json = (await res.json()) as { data?: Array<{ id?: unknown }> };
        const rows = Array.isArray(json.data) ? json.data : [];
        const seen = new Set<string>();
        const options: ModelCatalog["options"] = [];
        for (const row of rows) {
          const id = typeof row.id === "string" ? row.id : "";
          if (!id || seen.has(id)) continue;
          seen.add(id);
          options.push({ id, label: id });
        }
        if (options.length) catalog = { default: options[0].id, options };
      } catch {
        // keep DEFAULT_MODELS — never fail the instance on a catalog miss
      }
    };
    await fetchModels();

    const sendTurn = async (turn: SendTurnInput): Promise<TurnStartResult> => {
      const { threadId } = turn;
      if (active.has(threadId)) throw new Error("a turn is already running on this thread");
      const turnId = newId();
      const abort = new AbortController();
      active.set(threadId, { abort, turnId });

      const messages = [
        ...(turn.system ? [{ role: "system", content: turn.system }] : []),
        ...(turn.transcript ?? []).map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.text,
        })),
        { role: "user", content: turn.text },
      ];

      emit({ ...base(threadId, turnId), type: "turn.started" });

      void (async () => {
        try {
          const { text, usage } = await complete(messages, turn.model || catalog.default, {
            stream: true,
            signal: abort.signal,
            onDelta: (delta) =>
              emit({
                ...base(threadId, turnId),
                type: "content.delta",
                streamKind: "assistant_text",
                delta,
              }),
          });
          if (text.trim()) {
            emit({
              ...base(threadId, turnId),
              type: "item.completed",
              itemType: "assistant_text",
              text,
            });
          }
          active.delete(threadId);
          emit({
            ...base(threadId, turnId),
            type: "turn.completed",
            ok: true,
            ...(usage ? { usage } : {}),
          });
        } catch (e) {
          active.delete(threadId);
          const aborted = (e as Error).name === "AbortError";
          if (!aborted) {
            emit({ ...base(threadId, turnId), type: "runtime.error", message: (e as Error).message });
          }
          emit({
            ...base(threadId, turnId),
            type: "turn.completed",
            ok: false,
            stopReason: aborted ? "interrupted" : "error",
          });
        }
      })();

      return { turnId };
    };

    const adapter: ProviderAdapter = {
      provider: DRIVER_KIND,
      capabilities: {
        sessionModelSwitch: "in-session",
        computerMcp: false,
        images: false,
        queueing: false,
      },
      sendTurn,
      interruptTurn: async (threadId) => {
        active.get(threadId)?.abort.abort();
      },
      respondToRequest: async () => "unavailable" as const,
      hasSession: (threadId) => active.has(threadId),
      stopAll: async () => {
        for (const { abort } of active.values()) abort.abort();
      },
      onEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    return {
      instanceId: input.instanceId,
      driverKind: DRIVER_KIND,
      displayName: input.displayName,
      enabled: input.enabled,
      get models() {
        return catalog;
      },
      refreshModels: fetchModels,
      adapter,
      async snapshot(): Promise<ProviderSnapshot> {
        return { state: "available", authenticated: true, billing: "metered" };
      },
      async generateText(prompt: string): Promise<string> {
        const { text } = await complete([{ role: "user", content: prompt }], catalog.default, {
          stream: false,
        });
        return text;
      },
      async dispose(): Promise<void> {
        for (const { abort } of active.values()) abort.abort();
        listeners.clear();
      },
    };
  },
};
