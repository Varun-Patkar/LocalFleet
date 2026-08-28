import type { Bot } from "../api.ts";
import { createBot } from "../api.ts";
import { useFleetStore } from "../store.ts";

export interface SidebarProps {
  activeBot: string | null;
  onSelect(botId: string): void;
  onOpenSettings?: () => void;
}

const ENGINES = ["lmstudio", "ghcp", "fake"] as const;

function preview(bot: Bot, streaming: Record<string, string>): string {
  const text = streaming[bot.id];
  if (text) return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return bot.model ?? bot.engine;
}

export function Sidebar({ activeBot, onSelect, onOpenSettings }: SidebarProps) {
  const bots = useFleetStore((s) => s.bots);
  const streaming = useFleetStore((s) => s.streaming);
  const setBots = useFleetStore((s) => s.setBots);

  async function onNewBot() {
    const name = window.prompt("Bot name?");
    if (!name) return;
    const engine = window.prompt(`Engine (${ENGINES.join(" / ")})?`, "lmstudio");
    if (!engine || !ENGINES.includes(engine as (typeof ENGINES)[number])) return;
    const bot = await createBot({ name, engine });
    setBots([...bots, bot]);
    onSelect(bot.id);
  }

  return (
    <aside className="sidebar">
      <button className="new-bot" onClick={onNewBot}>
        + New bot
      </button>
      <ul className="contacts">
        {bots.map((bot) => (
          <li
            key={bot.id}
            className={`contact ${bot.id === activeBot ? "active" : ""}`}
            onClick={() => onSelect(bot.id)}
          >
            <div className="contact-top">
              <span className="contact-name">{bot.name}</span>
              {streaming[bot.id] ? <span className="unread" /> : null}
            </div>
            <div className="contact-preview">{preview(bot, streaming)}</div>
          </li>
        ))}
      </ul>
      {onOpenSettings && (
        <button
          className="settings-gear"
          aria-label="Open settings"
          onClick={onOpenSettings}
        >
          ⚙
        </button>
      )}
    </aside>
  );
}
