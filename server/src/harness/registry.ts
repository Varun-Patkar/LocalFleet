import {
  ProviderError,
  type AnyProviderDriver,
  type InstanceId,
  type ProviderInstance,
  type ProviderSnapshot,
} from "@localfleet/shared";
import type { EventBus } from "./bus.ts";

export class Registry {
  private readonly drivers = new Map<string, AnyProviderDriver>();
  private readonly instances = new Map<InstanceId, ProviderInstance>();

  constructor(private readonly bus: EventBus) {}

  register(driver: AnyProviderDriver): void {
    this.drivers.set(driver.driverKind, driver);
  }

  async ensureInstance(engine: string, instanceId: InstanceId): Promise<ProviderInstance> {
    const existing = this.instances.get(instanceId);
    if (existing) return existing;

    const driver = this.drivers.get(engine);
    if (!driver) throw new ProviderError("missing_cli", `no driver registered for engine "${engine}"`);

    const instance = await driver.create({
      instanceId,
      displayName: undefined,
      environment: {},
      enabled: true,
      config: driver.defaultConfig(),
    });
    instance.adapter.onEvent((e) => this.bus.emit(e));
    this.instances.set(instanceId, instance);
    return instance;
  }

  getInstance(instanceId: InstanceId): ProviderInstance | undefined {
    return this.instances.get(instanceId);
  }

  /** Stop every running agent turn and tear down each provider instance's
   * child process. Invoked by the shutdown "turns" step before containers. */
  async disposeAll(): Promise<void> {
    for (const instance of this.instances.values()) {
      try {
        await instance.adapter.stopAll();
      } catch {
        // best-effort — keep disposing the rest.
      }
      try {
        await instance.dispose();
      } catch {
        // best-effort — keep disposing the rest.
      }
    }
    this.instances.clear();
  }

  async snapshots(): Promise<Record<string, ProviderSnapshot>> {
    const result: Record<string, ProviderSnapshot> = {};
    for (const [instanceId, instance] of this.instances) {
      result[instanceId] = await instance.snapshot();
    }
    return result;
  }
}
