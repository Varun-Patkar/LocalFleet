import { useState } from "react";
import { Monitor, Clock } from "lucide-react";
import { ComputerPanel, type ComputerPanelApi } from "./ComputerPanel.tsx";
import { Routines } from "./Routines.tsx";

export interface RightRailProps {
  botId: string;
  computerApi: ComputerPanelApi;
}

export function RightRail({ botId, computerApi }: RightRailProps) {
  const [tab, setTab] = useState<"computer" | "routines">("computer");

  return (
    <aside className="right-rail">
      <div className="rail-tabs" role="tablist" aria-label="Panel tabs">
        <button
          role="tab"
          aria-selected={tab === "computer"}
          className={`rail-tab ${tab === "computer" ? "rail-tab--active" : ""}`}
          onClick={() => setTab("computer")}
        >
          <Monitor size={16} aria-hidden="true" />
          Computer
        </button>
        <button
          role="tab"
          aria-selected={tab === "routines"}
          className={`rail-tab ${tab === "routines" ? "rail-tab--active" : ""}`}
          onClick={() => setTab("routines")}
        >
          <Clock size={16} aria-hidden="true" />
          Routines
        </button>
      </div>
      <div className="rail-panel">
        {tab === "computer" ? (
          <ComputerPanel botId={botId} api={computerApi} />
        ) : (
          <Routines botId={botId} />
        )}
      </div>
    </aside>
  );
}
