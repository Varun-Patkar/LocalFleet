import { useEffect, useRef, useState } from "react";
import { Menu, PanelRight } from "lucide-react";
import { listBots, startComputer, setControl } from "./api.ts";
import { useFleetStore } from "./store.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { Thread } from "./components/Thread.tsx";
import { Composer } from "./components/Composer.tsx";
import { RightRail } from "./components/RightRail.tsx";
import { BotAvatar, deriveBotVisualState } from "./components/BotAvatar.tsx";
import { Settings } from "./components/Settings.tsx";
import { OnboardingSplash } from "./components/OnboardingSplash.tsx";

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

  function handleOpenOnboarding() {
    closeSettings();
    showOnboarding();
  }

  const activeBotData = bots.find((b) => b.id === activeBot);
  const activeName = activeBotData?.name;
  const botEvents = activeBot ? threads[activeBot] ?? [] : [];
  const avatarState = activeBotData
    ? deriveBotVisualState(botEvents, true, activeBotData.unread)
    : "idle";

  const appClasses = [
    "app",
    sidebarOpen ? "app--sidebar-open" : "",
    railOpen ? "app--rail-open" : "",
  ].filter(Boolean).join(" ");

  return (
    <div className={appClasses}>
      <Sidebar
        activeBot={activeBot}
        onSelect={(id) => { selectBot(id); setSidebarOpen(false); }}
        onOpenSettings={() => openSettings()}
      />

      <main className="chat">
        <header className="chat-header">
          <button
            className="drawer-toggle"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label="Toggle sidebar"
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          {activeBotData && (
            <BotAvatar name={activeBotData.name} state={avatarState} size={32} />
          )}
          <span className="chat-header__title">{activeName ?? "LocalFleet"}</span>
          {activeBot && (
            <button
              className="drawer-toggle rail-toggle"
              onClick={() => setRailOpen(!railOpen)}
              aria-label="Toggle panel"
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
        <Composer botId={activeBot} />
      </main>

      {activeBot && (
        <RightRail botId={activeBot} computerApi={{ startComputer, setControl }} />
      )}

      {settingsOpen && (
        <Settings
          onClose={closeSettings}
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

      {(sidebarOpen || railOpen) && (
        <div
          className="drawer-backdrop"
          onClick={() => { setSidebarOpen(false); setRailOpen(false); }}
        />
      )}
    </div>
  );
}
