// Adapted from OpenMausBot (Apache-2.0). See third_party/NOTICE.
//
// OpenAI-compatible driver for LM Studio's local server (and any endpoint
// speaking the chat-completions shape). The harness folds thread history and
// replays it as the transcript each turn; we emit token-level content.delta
// events and provide generateText for one-shot calls.
import {
  newEventId,
  newId,
  ProviderError,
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
const MODEL_FETCH_TIMEOUT_MS = 8_000;
const CHAT_TIMEOUT_MS = 120_000;

const DEFAULT_MODELS: ModelCatalog = {
  default: "local-model",
  options: [{ id: "local-model", label: "Local model" }],
};

export interface LmStudioConfig {
  url: string;
  apiKeyEnv?: string;
  apiKey?: string;
}

export interface OpenAiCompatibleDriverOptions {
  driverKind: string;
  displayName: string;
  defaultUrl: string;
  install?: ProviderDriver<LmStudioConfig>["install"];
}

function decodeConfig(raw: unknown, defaultUrl: string): LmStudioConfig {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    url:
      typeof o.url === "string"
        ? o.url.replace(/\/+$/, "")
        : defaultUrl.replace(/\/+$/, ""),
    apiKeyEnv: typeof o.apiKeyEnv === "string" && o.apiKeyEnv ? o.apiKeyEnv : undefined,
    apiKey: typeof o.apiKey === "string" && o.apiKey ? o.apiKey : undefined,
  };
}

interface CompleteResult {
  text: string;
  usage: { input: number; output: number } | null;
}

function resolveApiKey(config: LmStudioConfig, environment: Record<string, string>): string {
  return (
    config.apiKey ??
    (config.apiKeyEnv ? environment[config.apiKeyEnv] : undefined) ??
    (config.apiKeyEnv ? process.env[config.apiKeyEnv] : undefined) ??
    ""
  );
}

function authHeaders(apiKey: string): Record<string, string> {
  return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
}

function sanitizeUpstreamText(text: string, secrets: string[]): string {
  return secrets.reduce(
    (current, secret) => (secret ? current.split(secret).join("[redacted]") : current),
    text,
  );
}

function toErrorMessage(error: unknown, secrets: string[]): string {
  if (error instanceof ProviderError) {
    return sanitizeUpstreamText(error.message, secrets);
  }
  if (error instanceof Error) {
    return sanitizeUpstreamText(error.message, secrets);
  }
  return sanitizeUpstreamText(String(error), secrets);
}

async function fetchCatalog(
  config: LmStudioConfig,
  environment: Record<string, string>,
): Promise<ModelCatalog> {
  if (!config.url) {
    throw new Error("Remote endpoint is not configured");
  }

  const apiKey = resolveApiKey(config, environment);
  const res = await fetch(`${config.url}/models`, {
    headers: authHeaders(apiKey),
    signal: AbortSignal.timeout(MODEL_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = sanitizeUpstreamText(await res.text().catch(() => ""), [apiKey]);
    throw new Error(`upstream HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  }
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
  if (options.length === 0) return DEFAULT_MODELS;
  return { default: options[0].id, options };
}

export function createOpenAiCompatibleDriver(
  options: OpenAiCompatibleDriverOptions,
): ProviderDriver<LmStudioConfig> {
  const defaultUrl = options.defaultUrl.replace(/\/+$/, "");

  return {
    driverKind: options.driverKind,
    metadata: {
      displayName: options.displayName,
      supportsMultipleInstances: true,
      access: "custom",
    },
    install: options.install,
    decodeConfig: (raw) => decodeConfig(raw, defaultUrl),
    defaultConfig: () => decodeConfig({}, defaultUrl),
    models: DEFAULT_MODELS,
    probe: async (config, environment) => {
      if (!config.url) {
        return { state: "unavailable", authenticated: false, reason: "Remote endpoint is not configured" };
      }
      try {
        await fetchCatalog(config, environment);
        return { state: "available", authenticated: true, billing: "metered" };
      } catch (error) {
        return {
          state: "unavailable",
          authenticated: false,
          reason: toErrorMessage(error, [resolveApiKey(config, environment)]),
        };
      }
    },
    loadModels: async (config, environment) => {
      try {
        return await fetchCatalog(config, environment);
      } catch (error) {
        throw new ProviderError(
          "model_catalog_outage",
          toErrorMessage(error, [resolveApiKey(config, environment)]),
          { cause: error },
        );
      }
    },

    async create(input: DriverCreateInput<LmStudioConfig>): Promise<ProviderInstance> {
      const config = input.config;
      const url = config.url;
      const apiKey = resolveApiKey(config, input.environment);
      const listeners = new Set<RuntimeEventListener>();
      const active = new Map<ThreadId, { abort: AbortController; turnId: string; settled: Promise<void> }>();
      const secrets = [apiKey];
      let catalog = DEFAULT_MODELS;

      const emit = (event: RuntimeEvent): void => {
        for (const listener of [...listeners]) listener(event);
      };
      const base = (threadId: ThreadId, turnId: string) => ({
        eventId: newEventId(),
        provider: options.driverKind,
        threadId,
        turnId,
        createdAt: new Date().toISOString(),
      });

      const complete = async (
        messages: Array<{ role: string; content: unknown }>,
        model: string,
        opts: { stream: boolean; signal?: AbortSignal; onDelta?: (d: string) => void },
      ): Promise<CompleteResult> => {
        if (!url) {
          throw new Error("Remote endpoint is not configured");
        }

        const res = await fetch(`${url}/chat/completions`, {
          method: "POST",
          headers: { ...authHeaders(apiKey), "content-type": "application/json" },
          body: JSON.stringify({ model, messages, stream: opts.stream }),
          signal: opts.signal ?? AbortSignal.timeout(CHAT_TIMEOUT_MS),
        });
        if (!res.ok) {
          const body = sanitizeUpstreamText(await res.text().catch(() => ""), secrets);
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

      const refreshCatalog = async (): Promise<ModelCatalog> => {
        catalog = await fetchCatalog(config, input.environment);
        return catalog;
      };

      try {
        await refreshCatalog();
      } catch {
        catalog = DEFAULT_MODELS;
      }

      const sendTurn = async (turn: SendTurnInput): Promise<TurnStartResult> => {
        const { threadId } = turn;
        if (active.has(threadId)) throw new Error("a turn is already running on this thread");
        const turnId = newId();
        const abort = new AbortController();
        let markSettled!: () => void;
        const settled = new Promise<void>((resolve) => {
          markSettled = resolve;
        });
        active.set(threadId, { abort, turnId, settled });

        const userContent =
          turn.images && turn.images.length > 0
            ? [
                { type: "text", text: turn.text },
                ...turn.images.map((img) => ({
                  type: "image_url",
                  image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
                })),
              ]
            : turn.text;
        const messages = [
          ...(turn.system ? [{ role: "system", content: turn.system }] : []),
          ...(turn.transcript ?? []).map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: m.text,
          })),
          { role: "user", content: userContent },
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
          } catch (error) {
            active.delete(threadId);
            const aborted = (error as Error).name === "AbortError";
            if (!aborted) {
              emit({
                ...base(threadId, turnId),
                type: "runtime.error",
                message: toErrorMessage(error, secrets),
              });
            }
            emit({
              ...base(threadId, turnId),
              type: "turn.completed",
              ok: false,
              stopReason: aborted ? "interrupted" : "error",
            });
          } finally {
            markSettled();
          }
        })();

        return { turnId };
      };

      /** Abort every live turn and wait for each to emit its terminal event, so
       * no completion escapes after a caller (hot reload, shutdown) tears the
       * instance down. */
      const settleActiveTurns = async (): Promise<void> => {
        const pending = [...active.values()];
        for (const { abort } of pending) abort.abort();
        await Promise.allSettled(pending.map((turn) => turn.settled));
      };

      const adapter: ProviderAdapter = {
        provider: options.driverKind,
        capabilities: {
          sessionModelSwitch: "in-session",
          computerMcp: false,
          localComputerMcp: false,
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
          await settleActiveTurns();
        },
        onEvent: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };

      return {
        instanceId: input.instanceId,
        driverKind: options.driverKind,
        displayName: input.displayName,
        enabled: input.enabled,
        get models() {
          return catalog;
        },
        refreshModels: async () => {
          await refreshCatalog();
        },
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
          await settleActiveTurns();
          listeners.clear();
        },
      };
    },
  };
}

export const lmstudioDriver: ProviderDriver<LmStudioConfig> = createOpenAiCompatibleDriver({
  driverKind: DRIVER_KIND,
  displayName: "LM Studio",
  defaultUrl: DEFAULT_URL,
  install: {
    docsUrl: "https://lmstudio.ai/",
  },
});
