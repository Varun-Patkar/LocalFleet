import { useState, useEffect, useRef } from "react";
import { X, Copy, Check, CircleAlert, ExternalLink } from "lucide-react";
import type { EngineDescription } from "@localfleet/shared";
import {
  putConfig as apiPutConfig,
  type PublicConfig,
  type ConfigPatch,
} from "../api.ts";
import { useFleetStore } from "../store.ts";

interface SettingsApi {
  putConfig: (patch: ConfigPatch) => Promise<PublicConfig>;
}

export interface SettingsProps {
  onClose: () => void;
  onSaved?: () => void;
  onRefreshWarning?: (message: string) => void;
  section?: string | null;
  onOpenOnboarding?: () => void;
  api?: Partial<SettingsApi>;
}

/** Exported for testing. Resolves the current OS via userAgentData with navigator.platform fallback. */
export function resolvePlatform(): "win32" | "darwin" | "linux" {
  const uad = (navigator as { userAgentData?: { platform?: string } }).userAgentData;
  const raw = (uad?.platform ?? navigator.platform ?? "").toLowerCase();
  if (raw.includes("win")) return "win32";
  if (raw.includes("mac")) return "darwin";
  return "linux";
}

/** Default-model picker for one provider. Renders nothing until that engine
 * has reported at least one model. */
function ProviderDefaultModel({
  engine,
  value,
  onChange,
}: {
  engine: EngineDescription;
  value: string;
  onChange: (model: string) => void;
}) {
  if (engine.models.options.length === 0) return null;
  const id = `${engine.engine}-default-model`;
  return (
    <div className="field">
      <label htmlFor={id}>{engine.displayName} default model</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— unset —</option>
        {engine.models.options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Settings({ onClose, onSaved, onRefreshWarning, section, onOpenOnboarding, api }: SettingsProps) {
  const doputConfig = api?.putConfig ?? apiPutConfig;

  const storeEngines = useFleetStore((s) => s.engines);
  const storeConfig = useFleetStore((s) => s.config);
  const storeSetupError = useFleetStore((s) => s.setupError);
  const dataLoaded = storeConfig !== null;

  const [error, setError] = useState<string | null>(null);
  const [lmstudioUrl, setLmstudioUrl] = useState(() => storeConfig?.lmstudio.url ?? "");
  const [openaiUrl, setOpenaiUrl] = useState(() => storeConfig?.openaiCompat.url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [defaults, setDefaults] = useState<Record<string, string>>(() => ({ ...(storeConfig?.defaults ?? {}) }));
  const [copyResult, setCopyResult] = useState<{ key: string; ok: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const savingRef = useRef(false);
  // Tracks whether draft has been initialised from store config at least once.
  const configInitialized = useRef(false);

  // Sync draft fields from config on first arrival (handles loading → loaded transition).
  useEffect(() => {
    if (!storeConfig || configInitialized.current) return;
    configInitialized.current = true;
    setLmstudioUrl(storeConfig.lmstudio.url);
    setOpenaiUrl(storeConfig.openaiCompat.url);
    setDefaults({ ...storeConfig.defaults });
  }, [storeConfig]);

  useEffect(() => {
    if (!dataLoaded || !section) return;
    sectionRefs.current[section]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [section, dataLoaded]);

  async function handleSave() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const patch: ConfigPatch = {
      engines: {
        lmstudio: { url: lmstudioUrl },
        openaiCompat: { url: openaiUrl, ...(apiKey ? { apiKey } : {}) },
      },
      defaults,
    };
    try {
      const updated = await doputConfig(patch);
      useFleetStore.setState({ config: updated });
      setLmstudioUrl(updated.lmstudio.url);
      setOpenaiUrl(updated.openaiCompat.url);
      setApiKey("");
      setDefaults({ ...updated.defaults });
      onClose();
      onSaved?.();
      const refreshed = await useFleetStore.getState().loadSetup({ showOnboarding: false });
      if (!refreshed) {
        onRefreshWarning?.(useFleetStore.getState().setupError ?? "Provider refresh failed");
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function copyToClipboard(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyResult({ key, ok: true });
      setTimeout(() => setCopyResult((prev) => (prev?.key === key ? null : prev)), 2000);
    } catch {
      setCopyResult({ key, ok: false });
      setTimeout(() => setCopyResult((prev) => (prev?.key === key ? null : prev)), 3000);
    }
  }

  const ghcpEngine = storeEngines.find((e) => e.engine === "ghcp");
  const lmstudioEngine = storeEngines.find((e) => e.engine === "lmstudio");
  const openaiEngine = storeEngines.find((e) => e.engine === "openai-remote");

  const setDefault = (engine: string, model: string) =>
    setDefaults((prev) => ({ ...prev, [engine]: model }));

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="settings-modal">
      <div className="settings-content">
        <div className="settings-header">
          <h2 id="settings-title">Settings</h2>
          <button type="button" aria-label="Close settings" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {!dataLoaded && <div className="settings-loading">Loading...</div>}
        {error && (
          <div role="alert" className="settings-error">
            {error}
          </div>
        )}
        {storeSetupError && (
          <div role="alert" className="settings-refresh-error">
            Provider refresh failed: {storeSetupError}
            <button type="button" onClick={() => void useFleetStore.getState().loadSetup()}>
              Retry
            </button>
          </div>
        )}

        {dataLoaded && storeConfig && (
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
              {lmstudioEngine && (
                <ProviderDefaultModel
                  engine={lmstudioEngine}
                  value={defaults["lmstudio"] ?? ""}
                  onChange={(model) => setDefault("lmstudio", model)}
                />
              )}
            </section>

            <section ref={(el) => { sectionRefs.current["openai-remote"] = el; }}>
              <h3>OpenAI Compatible</h3>
              {openaiEngine && (
                <span className={`badge ${openaiEngine.state}`} data-testid="openai-remote-state">
                  {openaiEngine.state}
                </span>
              )}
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
                    storeConfig.openaiCompat.apiKeyConfigured
                      ? "configured — enter to change"
                      : "Enter API key"
                  }
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="new-password"
                />
                {storeConfig.openaiCompat.apiKeyConfigured && (
                  <span className="badge configured">configured</span>
                )}
              </div>
              {openaiEngine && (
                <ProviderDefaultModel
                  engine={openaiEngine}
                  value={defaults["openai-remote"] ?? ""}
                  onChange={(model) => setDefault("openai-remote", model)}
                />
              )}
            </section>

            {ghcpEngine && (
              <section ref={(el) => { sectionRefs.current["ghcp"] = el; }}>
                <h3>GitHub Copilot</h3>
                <span className={`badge ${ghcpEngine.state}`}>{ghcpEngine.state}</span>
                {ghcpEngine.version && (
                  <span className="version">Version: {ghcpEngine.version}</span>
                )}
                <ProviderDefaultModel
                  engine={ghcpEngine}
                  value={defaults["ghcp"] ?? ""}
                  onChange={(model) => setDefault("ghcp", model)}
                />
                {(ghcpEngine.install?.command || ghcpEngine.install?.signInCommand || ghcpEngine.install?.docsUrl) && (
                  <div className="action-cluster">
                    {ghcpEngine.install?.command && (
                      <button
                        type="button"
                        className={`action-btn${copyResult?.key === "install" ? (copyResult.ok ? " action-btn--success" : " action-btn--failure") : ""}`}
                        aria-label={
                          copyResult?.key === "install"
                            ? copyResult.ok
                              ? "Copied install command"
                              : "Copy install command failed"
                            : "Copy install command"
                        }
                        onClick={() => {
                          const platform = resolvePlatform();
                          const cmd =
                            ghcpEngine.install?.command?.[platform] ??
                            Object.values(ghcpEngine.install?.command ?? {})[0] ??
                            "";
                          void copyToClipboard("install", cmd);
                        }}
                      >
                        {copyResult?.key === "install"
                          ? copyResult.ok
                            ? <><Check size={14} aria-hidden="true" /> Copied!</>
                            : <><CircleAlert size={14} aria-hidden="true" /> Copy failed</>
                          : <><Copy size={14} aria-hidden="true" /> Copy install</>}
                      </button>
                    )}
                    {ghcpEngine.install?.signInCommand && (
                      <button
                        type="button"
                        className={`action-btn${copyResult?.key === "signin" ? (copyResult.ok ? " action-btn--success" : " action-btn--failure") : ""}`}
                        aria-label={
                          copyResult?.key === "signin"
                            ? copyResult.ok
                              ? "Copied sign-in command"
                              : "Copy sign-in command failed"
                            : "Copy sign-in command"
                        }
                        onClick={() =>
                          void copyToClipboard("signin", ghcpEngine.install!.signInCommand!)
                        }
                      >
                        {copyResult?.key === "signin"
                          ? copyResult.ok
                            ? <><Check size={14} aria-hidden="true" /> Copied!</>
                            : <><CircleAlert size={14} aria-hidden="true" /> Copy failed</>
                          : <><Copy size={14} aria-hidden="true" /> Copy sign-in</>}
                      </button>
                    )}
                    {ghcpEngine.install?.docsUrl && (
                      <a
                        href={ghcpEngine.install.docsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="action-link"
                        aria-label="Docs"
                      >
                        Docs <ExternalLink size={13} aria-hidden="true" />
                      </a>
                    )}
                  </div>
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
              <button type="button" disabled={saving} onClick={() => void handleSave()}>
                {saving ? "Saving settings" : "Save settings"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
