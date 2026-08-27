import type { RuntimeEvent, RuntimeEventListener, ThreadId } from "@localfleet/shared";

export class EventBus {
  private readonly global = new Set<RuntimeEventListener>();
  private readonly byThread = new Map<ThreadId, Set<RuntimeEventListener>>();

  emit(event: RuntimeEvent): void {
    for (const listener of this.global) listener(event);
    const threadListeners = this.byThread.get(event.threadId);
    if (threadListeners) for (const listener of threadListeners) listener(event);
  }

  subscribe(listener: RuntimeEventListener): () => void {
    this.global.add(listener);
    return () => this.global.delete(listener);
  }

  subscribeThread(threadId: ThreadId, listener: RuntimeEventListener): () => void {
    let set = this.byThread.get(threadId);
    if (!set) {
      set = new Set();
      this.byThread.set(threadId, set);
    }
    set.add(listener);
    return () => {
      const current = this.byThread.get(threadId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.byThread.delete(threadId);
    };
  }
}
