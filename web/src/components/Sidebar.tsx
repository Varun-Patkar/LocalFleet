import { useEffect, useRef, useState } from "react";
import { Plus, Settings, X } from "lucide-react";
import type { RuntimeEvent } from "@localfleet/shared";
import type { Bot } from "../api.ts";
import { useFleetStore, sortBots } from "../store.ts";
import { BotContextMenu, type BotMenuState } from "./BotContextMenu.tsx";
import { BotEditor } from "./BotEditor.tsx";
import { NewBotDialog } from "./NewBotDialog.tsx";
import { BotAvatar, deriveBotVisualState } from "./BotAvatar.tsx";

export interface SidebarProps {
  activeBot: string | null;
  onSelect(botId: string): void;
  onOpenSettings?: () => void;
  onCloseDrawer?: () => void;
  drawerOpen?: boolean;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Most recent event timestamp for a thread, falling back to the bot's creation time. */
export function latestActivityAt(events: RuntimeEvent[], fallback: string): string {
  let latest = fallback;
  for (const event of events) if (event.createdAt > latest) latest = event.createdAt;
  return latest;
}

/** Concise contact-row timestamp: time today, weekday this week, date beyond. */
export function formatActivityTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  if (at.toDateString() === now.toDateString()) return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const days = (now.getTime() - at.getTime()) / 86_400_000;
  if (days >= 0 && days < 7) return WEEKDAYS[at.getDay()];
  return `${MONTHS[at.getMonth()]} ${at.getDate()}`;
}

function preview(bot: Bot, streaming: Record<string, string>): string {
  const text = streaming[bot.id];
  if (text) return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return bot.model ?? bot.engine;
}

export function Sidebar({ activeBot, onSelect, onOpenSettings, onCloseDrawer, drawerOpen }: SidebarProps) {
  const bots = useFleetStore((s) => s.bots);
  const streaming = useFleetStore((s) => s.streaming);
  const engines = useFleetStore((s) => s.engines);
  const threads = useFleetStore((s) => s.threads);

  const [menuState, setMenuState] = useState<BotMenuState | null>(null);
  const [editorState, setEditorState] = useState<{ botId: string; mode: "edit" | "rename" } | null>(null);
  const [newBotOpen, setNewBotOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLElement | null>(null);
  const newBotRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (drawerOpen) drawerCloseRef.current?.focus();
  }, [drawerOpen]);

  const visibleBots = sortBots(bots);
  const pinnedBots = visibleBots.filter((b) => b.pinned);
  const otherBots = visibleBots.filter((b) => !b.pinned);

  function openMenu(state: BotMenuState, trigger: HTMLElement) {
    menuTriggerRef.current = trigger;
    setMenuState(state);
    setEditorState(null);
  }

  function closeNewBot() {
    setNewBotOpen(false);
    newBotRef.current?.focus();
  }

  const menuBot = menuState ? bots.find((b) => b.id === menuState.botId) : null;
  const editorBot = editorState ? bots.find((b) => b.id === editorState.botId) : null;
  const editorEngine = editorBot ? engines.find((e) => e.engine === editorBot.engine) : undefined;

  function renderContact(bot: Bot) {
    const botEvents = threads[bot.id] ?? [];
    const avatarState = deriveBotVisualState(botEvents, bot.id === activeBot, bot.unread);
    const activityAt = latestActivityAt(botEvents, bot.createdAt);
    return (
      <li
        key={bot.id}
        className={`contact ${bot.id === activeBot ? "active" : ""}`}
        tabIndex={0}
        role="option"
        aria-selected={bot.id === activeBot}
        onClick={() => onSelect(bot.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ botId: bot.id, x: e.clientX, y: e.clientY }, e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
            e.preventDefault();
            onSelect(bot.id);
            return;
          }
          if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          openMenu({ botId: bot.id, x: rect.left + 24, y: rect.top + 24 }, e.currentTarget);
        }}
      >
        <div className="contact-top">
          <BotAvatar name={bot.name} state={avatarState} size={28} />
          <span className="contact-name">{bot.name}</span>
          <time className="contact-time" dateTime={activityAt}>
            {formatActivityTime(activityAt)}
          </time>
          {bot.unread ? <span className="unread" /> : null}
        </div>
        <div className="contact-preview">{preview(bot, streaming)}</div>
      </li>
    );
  }

  return (
    <aside id="sidebar" className="sidebar" aria-label="Bots">
      <div className="sidebar-top">
        <button ref={newBotRef} className="new-bot" onClick={() => setNewBotOpen(true)}>
          <Plus size={16} aria-hidden="true" />
          New bot
        </button>
        {onCloseDrawer && (
          <button
            ref={drawerCloseRef}
            type="button"
            className="drawer-close"
            aria-label="Close sidebar"
            onClick={onCloseDrawer}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>

      {pinnedBots.length > 0 && (
        <section className="contact-group" aria-labelledby="contact-group-pinned">
          <h2 id="contact-group-pinned" className="contact-group__title">Pinned</h2>
          <ul className="contacts" role="listbox" aria-labelledby="contact-group-pinned">
            {pinnedBots.map(renderContact)}
          </ul>
        </section>
      )}

      <section className="contact-group" aria-labelledby="contact-group-all">
        <h2 id="contact-group-all" className="contact-group__title">
          {pinnedBots.length > 0 ? "Others" : "Bots"}
        </h2>
        <ul className="contacts" role="listbox" aria-labelledby="contact-group-all">
          {otherBots.map(renderContact)}
        </ul>
      </section>

      {onOpenSettings && (
        <button className="settings-gear" aria-label="Open settings" onClick={onOpenSettings}>
          <Settings size={18} aria-hidden="true" />
        </button>
      )}

      {newBotOpen && (
        <NewBotDialog onClose={closeNewBot} onCreated={(bot) => onSelect(bot.id)} />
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
