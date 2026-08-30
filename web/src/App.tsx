import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, PanelRight } from "lucide-react";
import { listBots, startComputer, setControl } from "./api.ts";
import { modelSupportsVision } from "@localfleet/shared";
import { useFleetStore } from "./store.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { Thread, isThreadGenerating } from "./components/Thread.tsx";
import { Composer } from "./components/Composer.tsx";
import { RightRail } from "./components/RightRail.tsx";
import { BotAvatar, deriveBotVisualState } from "./components/BotAvatar.tsx";
import { Settings } from "./components/Settings.tsx";
import { OnboardingSplash } from "./components/OnboardingSplash.tsx";

export const NARROW_QUERY = "(max-width: 768px)";

interface AppToast {
  id: number;
  message: string;
}

/** Tracks the drawer breakpoint so an open drawer cannot strand on resize. */
export function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia?.(NARROW_QUERY).matches === true,
  );

  useEffect(() => {
    const query = window.matchMedia?.(NARROW_QUERY);
    if (!query) return;
    const onChange = () => setNarrow(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return narrow;
}

export function App() {
  const bots = useFleetStore((s) => s.bots);
  const threads = useFleetStore((s) => s.threads);
  const activeBot = useFleetStore((s) => s.activeBot);
  const settingsOpen = useFleetStore((s) => s.settingsOpen);
  const settingsSection = useFleetStore((s) => s.settingsSection);
  const onboardingVisible = useFleetStore((s) => s.onboardingVisible);
  const engines = useFleetStore((s) => s.engines);
  const setupError = useFleetStore((s) => s.setupError);
  const setBots = useFleetStore((s) => s.setBots);
  const selectBot = useFleetStore((s) => s.selectBot);
  const loadThread = useFleetStore((s) => s.loadThread);
  const connectSSE = useFleetStore((s) => s.connectSSE);
  const loadSetup = useFleetStore((s) => s.loadSetup);
  const openSettings = useFleetStore((s) => s.openSettings);
  const closeSettings = useFleetStore((s) => s.closeSettings);
  const dismissOnboarding = useFleetStore((s) => s.dismissOnboarding);
  const showOnboarding = useFleetStore((s) => s.showOnboarding);
  const restoredActiveBot = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [toast, setToast] = useState<AppToast | null>(null);
  const toastId = useRef(0);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const isNarrow = useIsNarrow();

  useEffect(() => {
    const close = connectSSE();
    return close;
  }, [connectSSE]);

  useEffect(() => {
    void listBots().then(setBots);
  }, [setBots]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  useEffect(() => {
    if (restoredActiveBot.current || bots.length === 0) return;
    restoredActiveBot.current = true;
    if (!activeBot) return;
    if (!bots.some((bot) => bot.id === activeBot)) {
      void selectBot(null);
      return;
    }
    void loadThread(activeBot);
  }, [activeBot, bots, loadThread, selectBot]);

  // Widening past the drawer breakpoint returns both panes to the grid.
  useEffect(() => {
    if (isNarrow) return;
    setSidebarOpen(false);
    setRailOpen(false);
  }, [isNarrow]);

  const closeSidebar = useCallback(() => {
    setSidebarOpen(false);
    sidebarToggleRef.current?.focus();
  }, []);

  const closeRail = useCallback(() => {
    setRailOpen(false);
    railToggleRef.current?.focus();
  }, []);

  const drawerOpen = sidebarOpen || railOpen;

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (sidebarOpen) closeSidebar();
      if (railOpen) closeRail();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, sidebarOpen, railOpen, closeSidebar, closeRail]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast?.id]);

  function showToast(message: string) {
    setToast({ id: ++toastId.current, message });
  }

  function handleOpenOnboarding() {
    closeSettings();
    showOnboarding();
  }

  const activeBotData = bots.find((b) => b.id === activeBot);
  const activeName = activeBotData?.name;
  const botEvents = activeBot ? threads[activeBot] ?? [] : [];
  const routineRevision = botEvents.filter(
    (event) => event.type === "routine.proposal.resolved" && event.proposal.status === "approved",
  ).length;
  const avatarState = activeBotData
    ? deriveBotVisualState(botEvents, true, activeBotData.unread)
    : "idle";
  const titleBarOverlay = new URLSearchParams(window.location.search).get("titleBarOverlay") === "1";

  const appClasses = [
    "app",
    activeBot ? "" : "app--no-rail",
    sidebarOpen ? "app--sidebar-open" : "",
    railOpen ? "app--rail-open" : "",
  ].filter(Boolean).join(" ");

  return (
    <div className={appClasses}>
      <Sidebar
        activeBot={activeBot}
        onSelect={(id) => { selectBot(id); setSidebarOpen(false); }}
        onOpenSettings={() => openSettings()}
        onCloseDrawer={isNarrow ? closeSidebar : undefined}
        drawerOpen={sidebarOpen}
      />

      <main className="chat">
        <header className="chat-header">
          <button
            ref={sidebarToggleRef}
            className="drawer-toggle"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label="Toggle sidebar"
            aria-expanded={sidebarOpen}
            aria-controls="sidebar"
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          {activeBotData && (
            <BotAvatar name={activeBotData.name} state={avatarState} size={32} />
          )}
          <span className="chat-header__title">{activeName ?? "LocalFleet"}</span>
          {activeBot && (
            <button
              ref={railToggleRef}
              className="drawer-toggle rail-toggle"
              onClick={() => setRailOpen(!railOpen)}
              aria-label="Toggle panel"
              aria-expanded={railOpen}
              aria-controls="right-rail"
            >
              <PanelRight size={20} aria-hidden="true" />
            </button>
          )}
        </header>
        {activeBot ? (
          <Thread botId={activeBot} events={threads[activeBot] ?? []} />
        ) : (
          <div className="empty">Select a bot to start chatting</div>
        )}
        <Composer
          botId={activeBot}
          generating={isThreadGenerating(botEvents)}
          vision={modelSupportsVision(activeBotData?.model)}
        />
      </main>

      {activeBot && (
        <RightRail
          botId={activeBot}
          computerApi={{ startComputer, setControl }}
          titleBarOverlay={titleBarOverlay}
          onCloseDrawer={isNarrow ? closeRail : undefined}
          drawerOpen={railOpen}
          routineRevision={routineRevision}
        />
      )}

      {settingsOpen && (
        <Settings
          onClose={closeSettings}
          onSaved={() => showToast("Settings saved")}
          onRefreshWarning={(message) =>
            showToast(`Settings saved, but provider refresh failed: ${message}`)
          }
          section={settingsSection}
          onOpenOnboarding={handleOpenOnboarding}
        />
      )}
      {onboardingVisible && (
        <OnboardingSplash
          engines={engines}
          setupError={setupError}
          onConfigure={(engine) => openSettings(engine)}
          onDismiss={dismissOnboarding}
          onRetry={() => void loadSetup()}
        />
      )}

      {toast && (
        <div key={toast.id} className="app-toast" role="status">
          {toast.message}
        </div>
      )}

      {drawerOpen && (
        <button
          type="button"
          className="drawer-backdrop"
          aria-label="Close drawer"
          onClick={() => { if (sidebarOpen) closeSidebar(); if (railOpen) closeRail(); }}
        />
      )}
    </div>
  );
}
