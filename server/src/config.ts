import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_FILENAME = "config.json";

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALFLEET_DATA_DIR || join(homedir(), ".localfleet");
}
export function paths(dataDir = resolveDataDir()) {
  return {
    dataDir,
    config: join(dataDir, CONFIG_FILENAME),
    sqlite: join(dataDir, "store.sqlite"),
    threadsDir: join(dataDir, "threads"),
    workspaceDir: join(dataDir, "fleet-workspace"),
  };
}
export const DATA_DIR = resolveDataDir();
export const HARNESS_PORT = Number(process.env.LOCALFLEET_PORT || 8799);
