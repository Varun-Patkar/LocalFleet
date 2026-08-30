export const ROUTINE_CHANNELS = {
  create: "localfleet:routines:create",
  delete: "localfleet:routines:delete",
  decide: "localfleet:routines:decide",
} as const;

const MAX_ID_BYTES = 200;
const MAX_PROMPT_BYTES = 20_000;
const MIN_INTERVAL_MS = 60_000;
const MAX_INTERVAL_MS = 525_600 * 60_000;
const MAX_RESPONSE_BYTES = 1_000_000;

type Invoke = (channel: string, payload: unknown) => Promise<unknown>;

export interface RoutineBridge {
  createRoutine(botId: string, input: { prompt: string; intervalMs: number }): Promise<unknown>;
  deleteRoutine(routineId: string): Promise<unknown>;
  decideRoutineProposal(botId: string, proposalId: string, decision: "approve" | "reject"): Promise<unknown>;
}

export interface IpcMainPort {
  handle(
    channel: string,
    listener: (event: unknown, payload: unknown) => Promise<unknown>,
  ): unknown;
}

export interface RoutineHttpRequest {
  path: string;
  method: "POST" | "DELETE";
  body?: unknown;
}

export type RoutineRequest = (request: RoutineHttpRequest) => Promise<unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertExactKeys(payload: Record<string, unknown>, expected: readonly string[]): void {
  const supplied = Object.keys(payload).sort();
  const allowed = [...expected].sort();
  if (supplied.length !== allowed.length || supplied.some((key, index) => key !== allowed[index])) {
    throw new Error(`payload must contain only ${allowed.join(", ")}`);
  }
}

function boundedId(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (Buffer.byteLength(value, "utf8") > MAX_ID_BYTES || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`${label} is invalid or too long`);
  }
  return value;
}

function boundedPrompt(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("prompt must be a non-empty string");
  }
  if (Buffer.byteLength(value, "utf8") > MAX_PROMPT_BYTES) {
    throw new Error(`prompt must be at most ${MAX_PROMPT_BYTES} UTF-8 bytes`);
  }
  return value;
}

function boundedInterval(value: unknown): number {
  if (
    typeof value !== "number"
    || !Number.isSafeInteger(value)
    || value < MIN_INTERVAL_MS
    || value > MAX_INTERVAL_MS
  ) {
    throw new Error(`intervalMs must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS}`);
  }
  return value;
}

function requiredString(value: unknown, label: string, maxBytes = MAX_ID_BYTES): string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > maxBytes) {
    throw new Error(`invalid ${label} in LocalFleet routine response`);
  }
  return value;
}

function safeRoutine(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("invalid LocalFleet routine response");
  if (typeof value.lastRunAt !== "number" || !Number.isFinite(value.lastRunAt)) {
    throw new Error("invalid lastRunAt in LocalFleet routine response");
  }
  return {
    id: boundedId(value.id, "routine id"),
    botId: boundedId(value.botId, "routine botId"),
    prompt: requiredString(value.prompt, "routine prompt", MAX_PROMPT_BYTES),
    intervalMs: boundedInterval(value.intervalMs),
    lastRunAt: value.lastRunAt,
  };
}

function safeProposal(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("invalid LocalFleet proposal response");
  if (value.operation !== "create" && value.operation !== "update" && value.operation !== "delete") {
    throw new Error("invalid proposal operation in LocalFleet response");
  }
  if (value.status !== "pending" && value.status !== "approved" && value.status !== "rejected") {
    throw new Error("invalid proposal status in LocalFleet response");
  }
  return {
    id: boundedId(value.id, "proposal id"),
    botId: boundedId(value.botId, "proposal botId"),
    operation: value.operation,
    ...(value.targetRoutineId === undefined ? {} : { targetRoutineId: boundedId(value.targetRoutineId, "targetRoutineId") }),
    ...(value.prompt === undefined ? {} : { prompt: requiredString(value.prompt, "proposal prompt", MAX_PROMPT_BYTES) }),
    ...(value.intervalMs === undefined ? {} : { intervalMs: boundedInterval(value.intervalMs) }),
    ...(value.reason === undefined ? {} : { reason: requiredString(value.reason, "proposal reason", 2_000) }),
    status: value.status,
    createdAt: requiredString(value.createdAt, "proposal createdAt"),
    ...(value.decidedAt === undefined ? {} : { decidedAt: requiredString(value.decidedAt, "proposal decidedAt") }),
  };
}

function safeDecisionResult(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || typeof value.replayed !== "boolean" || !isRecord(value.event)) {
    throw new Error("invalid LocalFleet routine decision response");
  }
  if (value.event.type !== "routine.proposal.resolved") {
    throw new Error("invalid LocalFleet routine decision event");
  }
  const proposal = safeProposal(value.proposal);
  const eventProposal = safeProposal(value.event.proposal);
  return {
    proposal,
    event: {
      eventId: boundedId(value.event.eventId, "eventId"),
      provider: requiredString(value.event.provider, "event provider"),
      threadId: boundedId(value.event.threadId, "event threadId"),
      createdAt: requiredString(value.event.createdAt, "event createdAt"),
      type: "routine.proposal.resolved",
      proposal: eventProposal,
    },
    replayed: value.replayed,
  };
}

function senderUrl(event: unknown): string | undefined {
  if (!isRecord(event) || !isRecord(event.senderFrame)) return undefined;
  return typeof event.senderFrame.url === "string" ? event.senderFrame.url : undefined;
}

function assertTrustedSender(event: unknown, appUrl: string): void {
  const source = senderUrl(event);
  try {
    if (source && new URL(source).origin === new URL(appUrl).origin) return;
  } catch {
    // Fall through to the same renderer-safe error.
  }
  throw new Error("routine authority requires the trusted LocalFleet renderer");
}

export function createRoutineBridge(invoke: Invoke): RoutineBridge {
  const bridge: RoutineBridge = {
    createRoutine: (botId, input) => invoke(ROUTINE_CHANNELS.create, { botId, ...input }),
    deleteRoutine: (routineId) => invoke(ROUTINE_CHANNELS.delete, { routineId }),
    decideRoutineProposal: (botId, proposalId, decision) =>
      invoke(ROUTINE_CHANNELS.decide, { botId, proposalId, decision }),
  };
  return Object.freeze(bridge);
}

export function registerRoutineIpc(ipcMain: IpcMainPort, request: RoutineRequest, appUrl: string): void {
  ipcMain.handle(ROUTINE_CHANNELS.create, async (event, payload) => {
    assertTrustedSender(event, appUrl);
    if (!isRecord(payload)) throw new Error("create routine payload must be an object");
    assertExactKeys(payload, ["botId", "prompt", "intervalMs"]);
    const botId = boundedId(payload.botId, "botId");
    return safeRoutine(await request({
      path: `/bots/${encodeURIComponent(botId)}/routines`,
      method: "POST",
      body: { prompt: boundedPrompt(payload.prompt), intervalMs: boundedInterval(payload.intervalMs) },
    }));
  });

  ipcMain.handle(ROUTINE_CHANNELS.delete, async (event, payload) => {
    assertTrustedSender(event, appUrl);
    if (!isRecord(payload)) throw new Error("delete routine payload must be an object");
    assertExactKeys(payload, ["routineId"]);
    const routineId = boundedId(payload.routineId, "routineId");
    const result = await request({ path: `/routines/${encodeURIComponent(routineId)}`, method: "DELETE" });
    if (!isRecord(result) || result.ok !== true) throw new Error("invalid LocalFleet routine deletion response");
    return { ok: true };
  });

  ipcMain.handle(ROUTINE_CHANNELS.decide, async (event, payload) => {
    assertTrustedSender(event, appUrl);
    if (!isRecord(payload)) throw new Error("routine decision payload must be an object");
    assertExactKeys(payload, ["botId", "proposalId", "decision"]);
    const botId = boundedId(payload.botId, "botId");
    const proposalId = boundedId(payload.proposalId, "proposalId");
    if (payload.decision !== "approve" && payload.decision !== "reject") {
      throw new Error("decision must be approve or reject");
    }
    return safeDecisionResult(await request({
      path: `/bots/${encodeURIComponent(botId)}/routine-proposals/${encodeURIComponent(proposalId)}/decision`,
      method: "POST",
      body: { decision: payload.decision },
    }));
  });
}

export function createRoutineHttpRequest(
  baseUrl: string,
  uiBearer: string,
  fetchImpl: typeof fetch = fetch,
): RoutineRequest {
  return async ({ path, method, body }) => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${uiBearer}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES || text.includes(uiBearer)) {
      throw new Error(`LocalFleet routine request failed (${response.status})`);
    }
    let parsed: unknown;
    try {
      parsed = text.length === 0 ? {} : JSON.parse(text);
    } catch {
      throw new Error(`LocalFleet routine request failed (${response.status})`);
    }
    if (!response.ok || !isRecord(parsed)) {
      throw new Error(`LocalFleet routine request failed (${response.status})`);
    }
    return parsed;
  };
}