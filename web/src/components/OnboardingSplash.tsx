import { useState } from "react";
import { Copy, Check, CircleAlert, ExternalLink, Settings } from "lucide-react";
import type { EngineDescription } from "@localfleet/shared";

/** Resolves current OS — duplicated from Settings to keep the module self-contained. */
function resolvePlatform(): "win32" | "darwin" | "linux" {
  const uad = (navigator as { userAgentData?: { platform?: string } }).userAgentData;
  const raw = (uad?.platform ?? navigator.platform ?? "").toLowerCase();
  if (raw.includes("win")) return "win32";
  if (raw.includes("mac")) return "darwin";
  return "linux";
}

export interface OnboardingSplashProps {
  engines: EngineDescription[];
  setupError?: string | null;
  onConfigure: (engine: string) => void;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function OnboardingSplash({ engines, setupError, onConfigure, onDismiss, onRetry }: OnboardingSplashProps) {
  const someAvailable = engines.some((e) => e.state === "available");
  const [copyResult, setCopyResult] = useState<{ key: string; ok: boolean } | null>(null);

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

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="onboarding-title" className="onboarding-splash">
      <div className="onboarding-content">
        <h2 id="onboarding-title">Provider Setup</h2>
        <p>Configure at least one provider to start using LocalFleet.</p>

        {setupError && (
          <div role="alert" className="setup-error">
            <span>Could not detect providers: {setupError}</span>
            {onRetry && (
              <button type="button" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}

        <ul className="provider-list">
          {engines.map((engine) => {
            const install = engine.install;
            const platform = resolvePlatform();
            const installCmd = install?.command?.[platform] ?? (install?.command ? Object.values(install.command)[0] : undefined);
            const installKey = `install-${engine.engine}`;
            const signInKey = `signin-${engine.engine}`;

            return (
              <li key={engine.engine} className="provider-row">
                <span className="provider-name">{engine.displayName}</span>
                <span className={`provider-state ${engine.state}`}>{engine.state}</span>
                <div className="action-cluster">
                  {installCmd && (
                    <button
                      type="button"
                      className={`action-btn${copyResult?.key === installKey ? (copyResult.ok ? " action-btn--success" : " action-btn--failure") : ""}`}
                      aria-label={
                        copyResult?.key === installKey
                          ? copyResult.ok
                            ? `Copied ${engine.displayName} install command`
                            : `Copy ${engine.displayName} install command failed`
                          : `Copy ${engine.displayName} install command`
                      }
                      onClick={() => void copyToClipboard(installKey, installCmd)}
                    >
                      {copyResult?.key === installKey
                        ? copyResult.ok
                          ? <><Check size={14} aria-hidden="true" /> Copied!</>
                          : <><CircleAlert size={14} aria-hidden="true" /> Copy failed</>
                        : <><Copy size={14} aria-hidden="true" /> Copy install</>}
                    </button>
                  )}
                  {install?.signInCommand && (
                    <button
                      type="button"
                      className={`action-btn${copyResult?.key === signInKey ? (copyResult.ok ? " action-btn--success" : " action-btn--failure") : ""}`}
                      aria-label={
                        copyResult?.key === signInKey
                          ? copyResult.ok
                            ? `Copied ${engine.displayName} sign-in command`
                            : `Copy ${engine.displayName} sign-in command failed`
                          : `Copy ${engine.displayName} sign-in command`
                      }
                      onClick={() => void copyToClipboard(signInKey, install.signInCommand!)}
                    >
                      {copyResult?.key === signInKey
                        ? copyResult.ok
                          ? <><Check size={14} aria-hidden="true" /> Copied!</>
                          : <><CircleAlert size={14} aria-hidden="true" /> Copy failed</>
                        : <><Copy size={14} aria-hidden="true" /> Copy sign-in</>}
                    </button>
                  )}
                  {install?.docsUrl && (
                    <a
                      href={install.docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="action-link"
                      aria-label={`${engine.displayName} docs`}
                    >
                      Docs <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                  <button
                    type="button"
                    className="action-btn"
                    aria-label={`Configure ${engine.displayName}`}
                    onClick={() => onConfigure(engine.engine)}
                  >
                    <Settings size={14} aria-hidden="true" /> Configure
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="onboarding-footer">
          <button
            type="button"
            disabled={!someAvailable}
            onClick={someAvailable ? onDismiss : undefined}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
