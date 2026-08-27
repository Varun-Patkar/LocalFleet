export interface Routine {
  id: string;
  botId: string;
  prompt: string;
  intervalMs: number;
  lastRunAt: number;
}

// Minimal slice of the store the scheduler depends on, so tests can inject a mock.
export interface SchedulerStore {
  dueRoutines(now: number): Routine[];
  markRun(id: string, now: number): void;
}

export type RunTurn = (botId: string, text: string) => void;

export class Scheduler {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly store: SchedulerStore,
    private readonly runTurn: RunTurn,
  ) {}

  tick(now: number): void {
    for (const routine of this.store.dueRoutines(now)) {
      this.runTurn(routine.botId, routine.prompt);
      this.store.markRun(routine.id, now);
    }
  }

  start(): void {
    this.timer = setInterval(() => this.tick(Date.now()), 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
