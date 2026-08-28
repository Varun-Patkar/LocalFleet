import {
  type EngineDescription,
  ProviderError,
  type AnyProviderDriver,
  type InstanceId,
  type ModelCatalog,
  type ProviderInstance,
  type ProviderSnapshot,
} from "@localfleet/shared";
import type { EventBus } from "./bus.ts";

export class Registry {
  private readonly drivers = new Map<string, AnyProviderDriver>();
  private readonly instances = new Map<InstanceId, ProviderInstance>();

  constructor(
    private readonly bus: EventBus,
    private readonly configFor: (engine: string) => unknown = () => ({}),
  ) {}

  register(driver: AnyProviderDriver): void {
    this.drivers.set(driver.driverKind, driver);
  }

  hasEngine(engine: string): boolean {
    return this.drivers.has(engine);
  }

  async ensureInstance(engine: string, instanceId: InstanceId): Promise<ProviderInstance> {
    const existing = this.instances.get(instanceId);
    if (existing) return existing;

    const driver = this.drivers.get(engine);
    if (!driver) throw new ProviderError("missing_cli", `no driver registered for engine "${engine}"`);

    const config = driver.decodeConfig(this.configFor(engine));

    const instance = await driver.create({
      instanceId,
      displayName: undefined,
      environment: {},
      enabled: true,
      config,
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

  async describeEngines(): Promise<EngineDescription[]> {
    const descriptions: EngineDescription[] = [];

    for (const [engine, driver] of this.drivers) {
      const config = driver.decodeConfig(this.configFor(engine));
      const models = await this.describeCatalog(driver, config);
      const snapshot = await this.describeDriver(driver, config);

      descriptions.push({
        engine,
        displayName: driver.metadata.displayName,
        access: driver.metadata.access ?? "custom",
        install: driver.install,
        models,
        ...snapshot,
      });
    }

    return descriptions;
  }

  async refreshModels(engine: string): Promise<ModelCatalog> {
    const driver = this.drivers.get(engine);
    if (!driver) {
      const error = new Error(`unknown engine: ${engine}`) as Error & { statusCode: 404 };
      error.statusCode = 404;
      throw error;
    }
    const config = driver.decodeConfig(this.configFor(engine));
    return this.loadCatalog(driver, config);
  }

  async reloadEngines(engines: ReadonlySet<string>): Promise<void> {
    for (const [instanceId, instance] of [...this.instances]) {
      if (!engines.has(instance.driverKind)) continue;
      try {
        await instance.dispose();
      } finally {
        this.instances.delete(instanceId);
      }
    }
  }

  private async describeDriver(driver: AnyProviderDriver, config: unknown): Promise<ProviderSnapshot> {
    if (!driver.probe) {
      return { state: "available", authenticated: true };
    }

    try {
      return await driver.probe(config, {});
    } catch (error) {
      return {
        state: "unavailable",
        authenticated: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async loadCatalog(driver: AnyProviderDriver, config: unknown): Promise<ModelCatalog> {
    if (!driver.loadModels) return driver.models;
    return driver.loadModels(config, {});
  }

  private async describeCatalog(driver: AnyProviderDriver, config: unknown): Promise<ModelCatalog> {
    try {
      return await this.loadCatalog(driver, config);
    } catch {
      return driver.models;
    }
  }
}
