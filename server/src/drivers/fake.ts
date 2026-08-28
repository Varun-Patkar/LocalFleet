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

const models: ModelCatalog = {
  default: "fake-1",
  options: [{ id: "fake-1", label: "Fake" }],
};

type FakeConfig = Record<string, never>;

function createFakeAdapter(): ProviderAdapter {
  const listeners = new Set<RuntimeEventListener>();
  const sessions = new Set<ThreadId>();

  const emit = (event: RuntimeEvent): void => {
    for (const listener of listeners) listener(event);
  };

  const base = (threadId: ThreadId, turnId?: string) => ({
    eventId: newEventId(),
    provider: "fake",
    threadId,
    createdAt: new Date().toISOString(),
    ...(turnId ? { turnId } : {}),
  });

  return {
    provider: "fake",
    capabilities: { sessionModelSwitch: "unsupported" },
    async sendTurn(input: SendTurnInput): Promise<TurnStartResult> {
      const turnId = newId();
      sessions.add(input.threadId);
      emit({ ...base(input.threadId, turnId), type: "turn.started" });
      emit({
        ...base(input.threadId, turnId),
        type: "content.delta",
        streamKind: "assistant_text",
        delta: "hello",
      });
      emit({
        ...base(input.threadId, turnId),
        type: "item.completed",
        itemType: "assistant_text",
        text: "hello",
      });
      emit({ ...base(input.threadId, turnId), type: "turn.completed", ok: true });
      return { turnId };
    },
    async interruptTurn(): Promise<void> {},
    async respondToRequest(): Promise<"unavailable"> {
      return "unavailable";
    },
    hasSession(threadId: ThreadId): boolean {
      return sessions.has(threadId);
    },
    async stopAll(): Promise<void> {
      sessions.clear();
    },
    onEvent(listener: RuntimeEventListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const fakeDriver: ProviderDriver<FakeConfig> = {
  driverKind: "fake",
  metadata: { displayName: "Fake", supportsMultipleInstances: true, access: "custom" },
  decodeConfig(): FakeConfig {
    return {};
  },
  defaultConfig(): FakeConfig {
    return {};
  },
  models,
  async create(input: DriverCreateInput<FakeConfig>): Promise<ProviderInstance> {
    const adapter = createFakeAdapter();
    let disposed = false;
    return {
      instanceId: input.instanceId,
      driverKind: "fake",
      displayName: input.displayName,
      enabled: input.enabled,
      models,
      adapter,
      async snapshot(): Promise<ProviderSnapshot> {
        return disposed
          ? { state: "unavailable", authenticated: false, reason: "disposed" }
          : { state: "available", authenticated: true };
      },
      async dispose(): Promise<void> {
        disposed = true;
        await adapter.stopAll();
      },
    };
  },
};
