import { useEffect, useRef } from "react";
import { listBots, startComputer, setControl } from "./api.ts";
import { useFleetStore } from "./store.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { Thread } from "./components/Thread.tsx";
import { Composer } from "./components/Composer.tsx";
import { ComputerPanel } from "./components/ComputerPanel.tsx";
import { Routines } from "./components/Routines.tsx";

export function App() {
  const bots = useFleetStore((s) => s.bots);
  const threads = useFleetStore((s) => s.threads);
  const activeBot = useFleetStore((s) => s.activeBot);
  const setBots = useFleetStore((s) => s.setBots);
  const selectBot = useFleetStore((s) => s.selectBot);
  const loadThread = useFleetStore((s) => s.loadThread);
  const connectSSE = useFleetStore((s) => s.connectSSE);
  const restoredActiveBot = useRef(false);

  useEffect(() => {
    const close = connectSSE();
    return close;
  }, [connectSSE]);

  useEffect(() => {
    void listBots().then(setBots);
  }, [setBots]);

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

  const activeName = bots.find((b) => b.id === activeBot)?.name;

  return (
    <div className="app">
      <Sidebar activeBot={activeBot} onSelect={selectBot} />
      <main className="chat">
        <header className="chat-header">{activeName ?? "LocalFleet"}</header>
        {activeBot ? (
          <Thread botId={activeBot} events={threads[activeBot] ?? []} />
        ) : (
          <div className="empty">Select a bot to start chatting</div>
        )}
        <Composer botId={activeBot} />
      </main>
      {activeBot ? (
        <ComputerPanel botId={activeBot} api={{ startComputer, setControl }} />
      ) : null}
      {activeBot ? <Routines botId={activeBot} /> : null}
    </div>
  );
}
