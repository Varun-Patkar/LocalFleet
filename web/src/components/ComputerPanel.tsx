import { useState } from "react";
import { Play, Hand } from "lucide-react";

export type ControlDriver = "user" | "bot";

export interface ComputerPanelApi {
  startComputer(botId: string): Promise<{ viewerUrl: string }>;
  setControl(botId: string, driver: ControlDriver): unknown;
}

export interface ComputerPanelProps {
  botId: string;
  api: ComputerPanelApi;
}

export function ComputerPanel({ botId, api }: ComputerPanelProps) {
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [driver, setDriver] = useState<ControlDriver>("bot");

  async function start(): Promise<void> {
    const { viewerUrl } = await api.startComputer(botId);
    setViewerUrl(viewerUrl);
  }

  function toggle(): void {
    const next: ControlDriver = driver === "bot" ? "user" : "bot";
    setDriver(next);
    void api.setControl(botId, next);
  }

  return (
    <div className="computer-panel">
      {viewerUrl ? (
        <>
          <button type="button" className="control-btn" onClick={toggle} aria-label={driver === "bot" ? "Take over" : "Give back"}>
            <Hand size={16} aria-hidden="true" />
            {driver === "bot" ? "Take over" : "Give back"}
          </button>
          <iframe title={`${botId} desktop`} src={viewerUrl} className="computer-viewer" />
        </>
      ) : (
        <button type="button" className="control-btn" onClick={() => void start()} aria-label="Start computer">
          <Play size={16} aria-hidden="true" />
          Start computer
        </button>
      )}
    </div>
  );
}
