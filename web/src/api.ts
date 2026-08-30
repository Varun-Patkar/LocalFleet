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

const DESKTOP_ONLY_MESSAGE = "Available in the LocalFleet desktop app";

function desktopRoutineAuthority(): LocalFleetDesktopBridge {
  if (typeof window === "undefined" || window.localfleetDesktop === undefined) {
    throw new Error(DESKTOP_ONLY_MESSAGE);
  }
  return window.localfleetDesktop;
}

export function hasDesktopRoutineAuthority(): boolean {
  return typeof window !== "undefined" && window.localfleetDesktop !== undefined;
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

export async function sendTurn(botId: string, text: string, attachmentIds?: string[]): Promise<{ turnId: string }> {
  return json<{ turnId: string }>(
    await fetch(`/threads/${encodeURIComponent(botId)}/turns`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, ...(attachmentIds?.length ? { attachmentIds } : {}) }),
    }),
  );
}

/** Interrupt the running turn (if any) and send `text` as the next turn. */
export async function steerTurn(botId: string, text: string, attachmentIds?: string[]): Promise<{ turnId: string }> {
  return json<{ turnId: string }>(
    await fetch(`/threads/${encodeURIComponent(botId)}/steer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, ...(attachmentIds?.length ? { attachmentIds } : {}) }),
    }),
  );
}

/** Upload a pasted/selected image and get back its blob id. */
export async function uploadAttachment(
  botId: string,
  mimeType: string,
  dataBase64: string,
): Promise<{ id: string; mimeType: string }> {
  return json<{ id: string; mimeType: string }>(
    await fetch(`/threads/${encodeURIComponent(botId)}/attachments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType, dataBase64 }),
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
  return desktopRoutineAuthority().createRoutine(botId, input);
}

export async function deleteRoutine(id: string): Promise<{ ok: boolean }> {
  return desktopRoutineAuthority().deleteRoutine(id);
}

export async function decideRoutineProposal(
  botId: string,
  proposalId: string,
  decision: "approve" | "reject",
): Promise<{ proposal: RoutineProposalEventDetails; event: RuntimeEvent; replayed: boolean }> {
  return desktopRoutineAuthority().decideRoutineProposal(botId, proposalId, decision);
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
