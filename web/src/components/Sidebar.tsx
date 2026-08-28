import { useRef, useState } from "react";
import { Plus, Settings } from "lucide-react";
import type { Bot } from "../api.ts";
import { createBot } from "../api.ts";
import { useFleetStore, sortBots } from "../store.ts";
import { BotContextMenu, type BotMenuState } from "./BotContextMenu.tsx";
import { BotEditor } from "./BotEditor.tsx";
import { BotAvatar, deriveBotVisualState } from "./BotAvatar.tsx";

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
  const engines = useFleetStore((s) => s.engines);
  const threads = useFleetStore((s) => s.threads);
  const setBots = useFleetStore((s) => s.setBots);

  const [menuState, setMenuState] = useState<BotMenuState | null>(null);
  const [editorState, setEditorState] = useState<{ botId: string; mode: "edit" | "rename" } | null>(null);
  const menuTriggerRef = useRef<HTMLElement | null>(null);

  const visibleBots = sortBots(bots);

  function openMenu(state: BotMenuState, trigger: HTMLElement) {
    menuTriggerRef.current = trigger;
    setMenuState(state);
    setEditorState(null);
  }

  async function onNewBot() {
    const name = window.prompt("Bot name?");
    if (!name) return;
    const engine = window.prompt(`Engine (${ENGINES.join(" / ")})?`, "lmstudio");
    if (!engine || !ENGINES.includes(engine as (typeof ENGINES)[number])) return;
    const bot = await createBot({ name, engine });
    setBots([...bots, bot]);
    onSelect(bot.id);
  }

  const menuBot = menuState ? bots.find((b) => b.id === menuState.botId) : null;
  const editorBot = editorState ? bots.find((b) => b.id === editorState.botId) : null;
  const editorEngine = editorBot ? engines.find((e) => e.engine === editorBot.engine) : undefined;

  return (
    <aside className="sidebar">
      <button className="new-bot" onClick={onNewBot} aria-label="New bot">
        <Plus size={16} aria-hidden="true" />
        New bot
      </button>
      <ul className="contacts">
        {visibleBots.map((bot) => {
          const botEvents = threads[bot.id] ?? [];
          const avatarState = deriveBotVisualState(botEvents, bot.id === activeBot, bot.unread);
          return (
            <li
              key={bot.id}
              className={`contact ${bot.id === activeBot ? "active" : ""}`}
              tabIndex={0}
              onClick={() => onSelect(bot.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu({ botId: bot.id, x: e.clientX, y: e.clientY }, e.currentTarget);
              }}
              onKeyDown={(e) => {
                if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                openMenu({ botId: bot.id, x: rect.left + 24, y: rect.top + 24 }, e.currentTarget);
              }}
            >
              <div className="contact-top">
                <BotAvatar name={bot.name} state={avatarState} size={28} />
                <span className="contact-name">{bot.name}</span>
                {bot.unread ? <span className="unread" /> : null}
              </div>
              <div className="contact-preview">{preview(bot, streaming)}</div>
            </li>
          );
        })}
      </ul>

      {onOpenSettings && (
        <button className="settings-gear" aria-label="Open settings" onClick={onOpenSettings}>
          <Settings size={18} aria-hidden="true" />
        </button>
      )}

      {menuState && menuBot && (
        <BotContextMenu
          bot={menuBot}
          position={{ x: menuState.x, y: menuState.y }}
          onClose={() => {
            setMenuState(null);
            menuTriggerRef.current?.focus();
          }}
          onEdit={(mode) => {
            setMenuState(null);
            setEditorState({ botId: menuState.botId, mode });
          }}
        />
      )}

      {editorState && editorBot && (
        <BotEditor
          bot={editorBot}
          engine={editorEngine}
          mode={editorState.mode}
          onClose={() => setEditorState(null)}
        />
      )}
    </aside>
  );
}
