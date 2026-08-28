import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "./config.ts";

export interface AppConfig {
  engines: {
    lmstudio: { url: string };
    openaiCompat: { url: string; apiKey: string };
  };
  defaults: Record<string, string>;
}

export interface PublicConfig {
  lmstudio: { url: string };
  openaiCompat: { url: string; apiKeyConfigured: boolean };
  defaults: Record<string, string>;
}

export interface ConfigPatch {
  engines?: {
    lmstudio?: { url?: string };
    openaiCompat?: { url?: string; apiKey?: string };
  };
  /** Replaces the whole defaults map so callers can drop stale engine keys. */
  defaults?: Record<string, string>;
}

export interface ConfigStore {
  read(): AppConfig;
  publicView(): PublicConfig;
  update(patch: ConfigPatch): AppConfig;
}

export const DEFAULT_CONFIG: AppConfig = {
  engines: {
    lmstudio: { url: "http://127.0.0.1:1234/v1" },
    openaiCompat: { url: "", apiKey: "" },
  },
  defaults: {},
};

function cloneConfig(config: AppConfig): AppConfig {
  return {
    engines: {
      lmstudio: { url: config.engines.lmstudio.url },
      openaiCompat: { url: config.engines.openaiCompat.url, apiKey: config.engines.openaiCompat.apiKey },
    },
    defaults: { ...config.defaults },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function configPath(dataDir: string): string {
  return paths(dataDir).config;
}

function loadConfigFromDisk(path: string): AppConfig {
  if (!existsSync(path)) {
    return cloneConfig(DEFAULT_CONFIG);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load config from ${path}: ${message}`);
  }

  if (!isRecord(parsed)) {
    const kind = parsed === null ? "null" : Array.isArray(parsed) ? "array" : typeof parsed;
    throw new Error(`Failed to load config from ${path}: expected a JSON object, got ${kind}`);
  }

  const next = cloneConfig(DEFAULT_CONFIG);
  const engines = isRecord(parsed.engines) ? parsed.engines : undefined;

  if (isRecord(engines?.lmstudio) && typeof engines.lmstudio.url === "string") {
    next.engines.lmstudio.url = engines.lmstudio.url;
  }
  if (isRecord(engines?.openaiCompat)) {
    if (typeof engines.openaiCompat.url === "string") {
      next.engines.openaiCompat.url = engines.openaiCompat.url;
    }
    if (typeof engines.openaiCompat.apiKey === "string") {
      next.engines.openaiCompat.apiKey = engines.openaiCompat.apiKey;
    }
  }

  if (isRecord(parsed.defaults)) {
    for (const [key, value] of Object.entries(parsed.defaults)) {
      if (typeof value === "string") {
        next.defaults[key] = value;
      }
    }
  }

  return next;
}

function writeConfig(path: string, config: AppConfig): void {
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  renameSync(tempPath, path);
}

function mergePatch(config: AppConfig, patch: ConfigPatch): AppConfig {
  const next = cloneConfig(config);

  if (patch.engines?.lmstudio?.url !== undefined) {
    next.engines.lmstudio.url = patch.engines.lmstudio.url;
  }
  if (patch.engines?.openaiCompat?.url !== undefined) {
    next.engines.openaiCompat.url = patch.engines.openaiCompat.url;
  }
  if (patch.engines?.openaiCompat?.apiKey !== undefined) {
    next.engines.openaiCompat.apiKey = patch.engines.openaiCompat.apiKey;
  }
  if (patch.defaults) {
    next.defaults = { ...patch.defaults };
  }

  return next;
}

function toPublicConfig(config: AppConfig): PublicConfig {
  return {
    lmstudio: { url: config.engines.lmstudio.url },
    openaiCompat: {
      url: config.engines.openaiCompat.url,
      apiKeyConfigured: config.engines.openaiCompat.apiKey.length > 0,
    },
    defaults: { ...config.defaults },
  };
}

export function openConfigStore(dataDir: string): ConfigStore {
  mkdirSync(dataDir, { recursive: true });
  const path = configPath(dataDir);
  let current = loadConfigFromDisk(path);

  return {
    read() {
      return cloneConfig(current);
    },
    publicView() {
      return toPublicConfig(current);
    },
    update(patch: ConfigPatch) {
      current = mergePatch(current, patch);
      writeConfig(path, current);
      return cloneConfig(current);
    },
  };
}