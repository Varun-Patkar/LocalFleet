import { buildApp, runTurn } from "./app.ts";
import { openStore } from "./store.ts";
import { EventBus } from "./harness/bus.ts";
import { Registry } from "./harness/registry.ts";
import { fakeDriver } from "./drivers/fake.ts";
import { lmstudioDriver } from "./drivers/lmstudio.ts";
import { ghcpDriver } from "./drivers/ghcp.ts";
import { ContainerManager, dockerRunner } from "./container/manager.ts";
import { Scheduler } from "./routines/scheduler.ts";
import { DATA_DIR, HARNESS_PORT } from "./config.ts";

const store = openStore(DATA_DIR);
const bus = new EventBus();
const registry = new Registry(bus);
const containers = new ContainerManager(dockerRunner, DATA_DIR);

registry.register(fakeDriver);

// --- Additional drivers registered in later tasks ---
registry.register(lmstudioDriver); // Task 8
registry.register(ghcpDriver); // Task 12

const app = buildApp({ store, registry, bus, containers });

const scheduler = new Scheduler(store, (botId, text) => {
  void runTurn({ store, registry, bus, containers }, botId, text);
});
scheduler.start();

app
  .listen({ port: HARNESS_PORT, host: "127.0.0.1" })
  .then((address) => {
    app.log.info(`localfleet harness listening on ${address}`);
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
