import type {
  RuntimeEvent,
  EngineDescription,
  ModelCatalog,
  RoutineProposalEventDetails,
} from "@localfleet/shared";
export type { EngineDescription, ModelCatalog };

export interface Bot {
  id: string;
  name: string;
  engine: string;
  model?: string;
  createdAt: string;
  pinned: boolean;
  unread: boolean;
  hidden: boolean;
}

export interface CreateBotInput {
  name: string;
  engine: string;
  model?: string;
}

export type BotPatch = Partial<Pick<Bot, "name" | "model" | "pinned" | "unread" | "hidden">>;

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  return json<T>(await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

let sessionToken: Promise<string> | null = null;

async function getSessionToken(): Promise<string> {
  sessionToken ??= json<{ csrfToken: string }>(await fetch("/session", { credentials: "same-origin" }))
    .then((session) => session.csrfToken)
    .catch((error) => {
      sessionToken = null;
      throw error;
    });
  return sessionToken;
}

async function humanRequest<T>(url: string, method: string, body?: unknown): Promise<T> {
  const csrfToken = await getSessionToken();
  return json<T>(await fetch(url, {
    method,
    credentials: "same-origin",
    headers: {
      "X-LocalFleet-CSRF": csrfToken,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

export function resetSessionForTests(): void {
  sessionToken = null;
}

async function requestBot(url: string, method = "GET", body?: unknown): Promise<Bot> {
  return request<Bot>(url, method, body);
}

export async function listBots(): Promise<Bot[]> {
  return request<Bot[]>("/bots");
}

export async function createBot(input: CreateBotInput): Promise<Bot> {
  return requestBot("/bots", "POST", input);
}

export async function patchBot(id: string, patch: BotPatch): Promise<Bot> {
  return requestBot(`/bots/${encodeURIComponent(id)}`, "PATCH", patch);
}

export async function deleteBot(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/bots/${encodeURIComponent(id)}`, "DELETE");
}

export async function duplicateBot(id: string): Promise<Bot> {
  return requestBot(`/bots/${encodeURIComponent(id)}/duplicate`, "POST");
}

export async function sendTurn(botId: string, text: string): Promise<{ turnId: string }> {
  return json<{ turnId: string }>(
    await fetch(`/threads/${encodeURIComponent(botId)}/turns`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
}

export async function getThread(botId: string): Promise<RuntimeEvent[]> {
  return json<RuntimeEvent[]>(await fetch(`/threads/${encodeURIComponent(botId)}`));
}

export async function respondToRequest(
  botId: string,
  requestId: string,
  decision: { behavior: "allow" | "deny" | "answer"; message?: string },
): Promise<{ outcome: string }> {
  return json<{ outcome: string }>(
    await fetch(
      `/threads/${encodeURIComponent(botId)}/requests/${encodeURIComponent(requestId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision),
      },
    ),
  );
}

export async function startComputer(botId: string): Promise<{ viewerUrl: string }> {
  return json<{ viewerUrl: string }>(
    await fetch(`/bots/${encodeURIComponent(botId)}/computer`, { method: "POST" }),
  );
}

export async function setControl(
  botId: string,
  driver: "user" | "bot",
): Promise<{ driver: "user" | "bot" }> {
  return json<{ driver: "user" | "bot" }>(
    await fetch(`/bots/${encodeURIComponent(botId)}/computer/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver }),
    }),
  );
}

export interface Routine {
  id: string;
  botId: string;
  prompt: string;
  intervalMs: number;
  lastRunAt: number;
}

export async function listRoutines(botId: string): Promise<Routine[]> {
  return json<Routine[]>(await fetch(`/bots/${encodeURIComponent(botId)}/routines`));
}

export async function createRoutine(
  botId: string,
  input: { prompt: string; intervalMs: number },
): Promise<Routine> {
  return humanRequest<Routine>(`/bots/${encodeURIComponent(botId)}/routines`, "POST", input);
}

export async function deleteRoutine(id: string): Promise<{ ok: boolean }> {
  return humanRequest<{ ok: boolean }>(`/routines/${encodeURIComponent(id)}`, "DELETE");
}

export async function decideRoutineProposal(
  botId: string,
  proposalId: string,
  decision: "approve" | "reject",
): Promise<{ proposal: RoutineProposalEventDetails; event: RuntimeEvent; replayed: boolean }> {
  const csrfToken = await getSessionToken();
  const response = await fetch(
    `/bots/${encodeURIComponent(botId)}/routine-proposals/${encodeURIComponent(proposalId)}/decision`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-LocalFleet-CSRF": csrfToken },
      body: JSON.stringify({ decision }),
    },
  );
  const payload = await response.json() as {
    proposal?: RoutineProposalEventDetails;
    event?: RuntimeEvent;
    replayed?: boolean;
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error ?? `${response.status} ${response.statusText}`);
  return {
    proposal: payload.proposal!,
    event: payload.event!,
    replayed: payload.replayed === true,
  };
}

export interface PublicConfig {
  lmstudio: { url: string };
  openaiCompat: { url: string; apiKeyConfigured: boolean };
  defaults: Record<string, string>;
}

export interface ConfigPatch {
  engines?: {
    lmstudio?: { url?: string };
    openaiCompat?: { url?: string; apiKey?: string };
  };
  defaults?: Record<string, string>;
}

export async function listEngines(): Promise<EngineDescription[]> {
  return request<EngineDescription[]>("/engines");
}

export async function getConfig(): Promise<PublicConfig> {
  return request<PublicConfig>("/config");
}

export async function putConfig(patch: ConfigPatch): Promise<PublicConfig> {
  return request<PublicConfig>("/config", "PUT", patch);
}
