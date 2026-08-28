import type { EngineDescription } from "@localfleet/shared";

export interface OnboardingSplashProps {
  engines: EngineDescription[];
  setupError?: string | null;
  onConfigure: (engine: string) => void;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function OnboardingSplash({ engines, setupError, onConfigure, onDismiss, onRetry }: OnboardingSplashProps) {
  const someAvailable = engines.some((e) => e.state === "available");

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
          {engines.map((engine) => (
            <li key={engine.engine} className="provider-row">
              <span className="provider-name">{engine.displayName}</span>
              <span className={`provider-state ${engine.state}`}>{engine.state}</span>
              <button
                type="button"
                onClick={() => onConfigure(engine.engine)}
              >
                Configure
              </button>
            </li>
          ))}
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
