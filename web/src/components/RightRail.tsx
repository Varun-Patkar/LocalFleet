import { useEffect, useRef, useState } from "react";
import { Monitor, Clock, X } from "lucide-react";
import { ComputerPanel, type ComputerPanelApi } from "./ComputerPanel.tsx";
import { Routines } from "./Routines.tsx";

export interface RightRailProps {
  botId: string;
  computerApi: ComputerPanelApi;
  titleBarOverlay?: boolean;
  onCloseDrawer?: () => void;
  drawerOpen?: boolean;
  routineRevision?: number;
}

const TABS = [
  { id: "computer", label: "Computer", Icon: Monitor },
  { id: "routines", label: "Routines", Icon: Clock },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function RightRail({
  botId,
  computerApi,
  titleBarOverlay,
  onCloseDrawer,
  drawerOpen,
  routineRevision = 0,
}: RightRailProps) {
  const [tab, setTab] = useState<TabId>("computer");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (drawerOpen) drawerCloseRef.current?.focus();
  }, [drawerOpen]);

  function onTabKeyDown(e: React.KeyboardEvent, index: number) {
    const targets: Record<string, number> = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const next = targets[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const id = TABS[next].id;
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  return (
    <aside id="right-rail" className="right-rail" aria-label="Bot panel">
      <div
        className={`rail-tabs${titleBarOverlay ? " rail-tabs--titlebar-overlay" : ""}`}
        role="tablist"
        aria-label="Panel tabs"
      >
        {TABS.map(({ id, label, Icon }, index) => (
          <button
            key={id}
            id={`rail-tab-${id}`}
            ref={(el) => { tabRefs.current[id] = el; }}
            role="tab"
            type="button"
            aria-selected={tab === id}
            aria-controls={`rail-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={`rail-tab ${tab === id ? "rail-tab--active" : ""}`}
            onClick={() => setTab(id)}
            onKeyDown={(e) => onTabKeyDown(e, index)}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
        {onCloseDrawer && (
          <button
            ref={drawerCloseRef}
            type="button"
            className="drawer-close"
            aria-label="Close panel"
            onClick={onCloseDrawer}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>
      <div
        className="rail-panel"
        role="tabpanel"
        id={`rail-panel-${tab}`}
        aria-labelledby={`rail-tab-${tab}`}
        tabIndex={0}
      >
        {tab === "computer" ? (
          <ComputerPanel botId={botId} api={computerApi} />
        ) : (
          <Routines botId={botId} refreshKey={routineRevision} />
        )}
      </div>
    </aside>
  );
}
