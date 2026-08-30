import { buildApp, INTERNAL_TOOLS_PROXY_PATH, runTurn } from "./app.ts";
import { openConfigStore } from "./config-store.ts";
import { openStore } from "./store.ts";
import { EventBus } from "./harness/bus.ts";
import { Registry } from "./harness/registry.ts";
import { lmstudioDriver } from "./drivers/lmstudio.ts";
import { ghcpDriver } from "./drivers/ghcp.ts";
import { openaiRemoteDriver } from "./drivers/openai-remote.ts";
import { ContainerManager, dockerRunner } from "./container/manager.ts";
import { Scheduler } from "./routines/scheduler.ts";
import { DATA_DIR, HARNESS_PORT } from "./config.ts";
import { BotCapabilityAuthority } from "./bot-capabilities.ts";
import { randomBytes } from "node:crypto";

// The supervisor supplies this only to the harness process. Delete it before
// any provider or MCP subprocess can inherit the desktop authority bearer.
const uiBearer = process.env.LOCALFLEET_UI_BEARER ?? randomBytes(32).toString("base64url");
delete process.env.LOCALFLEET_UI_BEARER;

const store = openStore(DATA_DIR);
const configStore = openConfigStore(DATA_DIR);
const bus = new EventBus();
const registry = new Registry(bus, (engine) => {
  const config = configStore.read();
  if (engine === "lmstudio") return config.engines.lmstudio;
  if (engine === "openai-remote") return config.engines.openaiCompat;
  return {};
});
const containers = new ContainerManager(dockerRunner, DATA_DIR);
const internalTools = {
  capabilities: new BotCapabilityAuthority(),
  baseUrl: `http://127.0.0.1:${HARNESS_PORT}`,
  command: process.execPath,
  args: [INTERNAL_TOOLS_PROXY_PATH],
};

// --- Drivers registered in production ---
registry.register(lmstudioDriver); // Task 8
registry.register(openaiRemoteDriver);
registry.register(ghcpDriver); // Task 12

const app = buildApp({ store, registry, bus, config: configStore, containers, internalTools, uiBearer });

const scheduler = new Scheduler(store, (botId, text) => {
  void runTurn({ store, registry, bus, containers, internalTools }, botId, text);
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
