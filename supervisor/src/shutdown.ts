export type ShutdownStep = "turns" | "containers" | "store" | "all";
export type ShutdownStatus = "running" | "done";

export interface ShutdownProgress {
  step: ShutdownStep;
  status: ShutdownStatus;
}

export interface ShutdownHooks {
  stopTurns: () => Promise<void>;
  stopContainers: () => Promise<void>;
  flush: () => Promise<void>;
}

// Ordered graceful shutdown. Electron-free so it is unit-testable and reused by
// the supervisor main process which forwards each yield to the progress window.
export async function* runShutdown(hooks: ShutdownHooks): AsyncGenerator<ShutdownProgress> {
  yield { step: "turns", status: "running" };
  await hooks.stopTurns();
  yield { step: "turns", status: "done" };

  yield { step: "containers", status: "running" };
  await hooks.stopContainers();
  yield { step: "containers", status: "done" };

  yield { step: "store", status: "running" };
  await hooks.flush();
  yield { step: "store", status: "done" };

  yield { step: "all", status: "done" };
}
