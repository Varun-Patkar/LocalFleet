import { useState, useEffect, useRef } from "react";
import type { EngineDescription, ModelCatalog } from "@localfleet/shared";
import {
  listEngines as apiListEngines,
  getConfig as apiGetConfig,
  putConfig as apiPutConfig,
  refreshModels as apiRefreshModels,
  type PublicConfig,
  type ConfigPatch,
} from "../api.ts";

interface SettingsApi {
  listEngines: () => Promise<EngineDescription[]>;
  getConfig: () => Promise<PublicConfig>;
  putConfig: (patch: ConfigPatch) => Promise<PublicConfig>;
  refreshModels: (engine: string) => Promise<ModelCatalog>;
}

export interface SettingsProps {
  onClose: () => void;
  section?: string | null;
  onOpenOnboarding?: () => void;
  api?: Partial<SettingsApi>;
}

export function Settings({ onClose, section, onOpenOnboarding, api }: SettingsProps) {
  const stableApi = useRef<SettingsApi>({
    listEngines: api?.listEngines ?? apiListEngines,
    getConfig: api?.getConfig ?? apiGetConfig,
    putConfig: api?.putConfig ?? apiPutConfig,
    refreshModels: api?.refreshModels ?? apiRefreshModels,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [engines, setEngines] = useState<EngineDescription[]>([]);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [lmstudioUrl, setLmstudioUrl] = useState("");
  const [openaiUrl, setOpenaiUrl] = useState("");
  const [apiKey, setApiKey] = useState(""); // write-only: never pre-populated
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    void Promise.all([stableApi.current.listEngines(), stableApi.current.getConfig()])
      .then(([loadedEngines, loadedConfig]) => {
        if (cancelled) return;
        setEngines(loadedEngines);
        setConfig(loadedConfig);
        setLmstudioUrl(loadedConfig.lmstudio.url);
        setOpenaiUrl(loadedConfig.openaiCompat.url);
        setDefaults({ ...loadedConfig.defaults });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!loading && section && sectionRefs.current[section]) {
      sectionRefs.current[section]?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [section, loading]);

  async function handleSave() {
    setError(null);
    const patch: ConfigPatch = {
      engines: {
        lmstudio: { url: lmstudioUrl },
        openaiCompat: { url: openaiUrl, ...(apiKey ? { apiKey } : {}) },
      },
      defaults,
    };
    try {
      const updated = await stableApi.current.putConfig(patch);
      setConfig(updated);
      setLmstudioUrl(updated.lmstudio.url);
      setOpenaiUrl(updated.openaiCompat.url);
      setApiKey(""); // clear write-only field after save
      setDefaults({ ...updated.defaults });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function copyToClipboard(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // clipboard unavailable; ignore
    }
  }

  const ghcpEngine = engines.find((e) => e.engine === "ghcp");
  const lmstudioEngine = engines.find((e) => e.engine === "lmstudio");

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="settings-modal">
      <div className="settings-content">
        <div className="settings-header">
          <h2 id="settings-title">Settings</h2>
          <button type="button" aria-label="Close settings" onClick={onClose}>
            ×
          </button>
        </div>

        {loading && <div className="settings-loading">Loading…</div>}
        {error && (
          <div role="alert" className="settings-error">
            {error}
          </div>
        )}

        {!loading && config && (
          <>
            <section ref={(el) => { sectionRefs.current["lmstudio"] = el; }}>
              <h3>LM Studio</h3>
              {lmstudioEngine && (
                <span className={`badge ${lmstudioEngine.state}`}>{lmstudioEngine.state}</span>
              )}
              <div className="field">
                <label htmlFor="lmstudio-url">LM Studio URL</label>
                <input
                  id="lmstudio-url"
                  type="text"
                  value={lmstudioUrl}
                  onChange={(e) => setLmstudioUrl(e.target.value)}
                />
              </div>
              {lmstudioEngine && lmstudioEngine.models.options.length > 0 && (
                <div className="field">
                  <label htmlFor="lmstudio-default-model">LM Studio default model</label>
                  <select
                    id="lmstudio-default-model"
                    value={defaults["lmstudio"] ?? ""}
                    onChange={(e) =>
                      setDefaults((prev) => ({ ...prev, lmstudio: e.target.value }))
                    }
                  >
                    <option value="">— unset —</option>
                    {lmstudioEngine.models.options.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </section>

            <section ref={(el) => { sectionRefs.current["openai-remote"] = el; }}>
              <h3>OpenAI Compatible</h3>
              <div className="field">
                <label htmlFor="openai-url">OpenAI Compatible URL</label>
                <input
                  id="openai-url"
                  type="text"
                  value={openaiUrl}
                  onChange={(e) => setOpenaiUrl(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="openai-api-key">API Key</label>
                <input
                  id="openai-api-key"
                  type="password"
                  value={apiKey}
                  placeholder={
                    config.openaiCompat.apiKeyConfigured
                      ? "configured — enter to change"
                      : "Enter API key"
                  }
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="new-password"
                />
                {config.openaiCompat.apiKeyConfigured && (
                  <span className="badge configured">configured</span>
                )}
              </div>
            </section>

            {ghcpEngine && (
              <section ref={(el) => { sectionRefs.current["ghcp"] = el; }}>
                <h3>GitHub Copilot</h3>
                <span className={`badge ${ghcpEngine.state}`}>{ghcpEngine.state}</span>
                {ghcpEngine.version && (
                  <span className="version">Version: {ghcpEngine.version}</span>
                )}
                {ghcpEngine.install?.command && (
                  <div className="field">
                    <button
                      type="button"
                      onClick={() => {
                        const platform = /Win/i.test(navigator.platform)
                          ? "win32"
                          : /Mac/i.test(navigator.platform)
                            ? "darwin"
                            : "linux";
                        const cmd =
                          ghcpEngine.install?.command?.[
                            platform as "win32" | "darwin" | "linux"
                          ] ??
                          Object.values(ghcpEngine.install?.command ?? {})[0] ??
                          "";
                        void copyToClipboard("install", cmd);
                      }}
                    >
                      {copiedKey === "install" ? "Copied!" : "Copy install command"}
                    </button>
                  </div>
                )}
                {ghcpEngine.install?.signInCommand && (
                  <div className="field">
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboard("signin", ghcpEngine.install!.signInCommand!)
                      }
                    >
                      {copiedKey === "signin" ? "Copied!" : "Copy sign-in command"}
                    </button>
                  </div>
                )}
                {ghcpEngine.install?.docsUrl && (
                  <a
                    href={ghcpEngine.install.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Docs
                  </a>
                )}
              </section>
            )}

            <div className="settings-footer">
              {onOpenOnboarding && (
                <button type="button" onClick={onOpenOnboarding}>
                  Provider setup
                </button>
              )}
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button type="button" onClick={() => void handleSave()}>
                Save settings
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
