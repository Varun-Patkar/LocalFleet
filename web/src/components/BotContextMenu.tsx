import { useEffect, useRef, useState } from "react";
import { Bell, BellOff, Copy, Pencil, Pin, PinOff, Trash2, Type } from "lucide-react";
import type { Bot, BotPatch } from "../api.ts";
import { useFleetStore } from "../store.ts";

export interface BotMenuState {
  botId: string;
  x: number;
  y: number;
}

export function positionMenu(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const margin = 8;
  return {
    left: Math.max(margin, Math.min(x, viewport.width - margin - menuWidth)),
    top: Math.max(margin, Math.min(y, viewport.height - margin - menuHeight)),
  };
}

const MENU_W = 228;
const MENU_H = 360;

interface Actions {
  patchBotAction(id: string, patch: BotPatch): Promise<Bot>;
  deleteBotAction(id: string): Promise<void>;
  duplicateBotAction(id: string): Promise<Bot>;
}

export interface BotContextMenuProps {
  bot: Bot;
  position: { x: number; y: number };
  onClose(): void;
  onEdit(mode: "edit" | "rename"): void;
  actions?: Partial<Actions>;
}

export function BotContextMenu({ bot, position, onClose, onEdit, actions }: BotContextMenuProps) {
  const storePatch = useFleetStore((s) => s.patchBotAction);
  const storeDelete = useFleetStore((s) => s.deleteBotAction);
  const storeDuplicate = useFleetStore((s) => s.duplicateBotAction);

  const doPatch = actions?.patchBotAction ?? storePatch;
  const doDelete = actions?.deleteBotAction ?? storeDelete;
  const doDuplicate = actions?.duplicateBotAction ?? storeDuplicate;

  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Latest-ref: dismiss handlers always call the current onClose without re-attaching
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  const pos = positionMenu(
    position.x,
    position.y,
    MENU_W,
    MENU_H,
    { width: window.innerWidth, height: window.innerHeight },
  );

  // Focus first item on open
  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, []);

  // Dismiss handlers — stable effect, reads latest onClose via ref
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); onCloseRef.current(); }
    }
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onCloseRef.current();
    }
    function onWindowBlur() { onCloseRef.current(); }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, []); // stable via onCloseRef

  function handleMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[idx < items.length - 1 ? idx + 1 : 0].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[idx > 0 ? idx - 1 : items.length - 1].focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1].focus();
    }
  }

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${bot.name}`}
      className="bot-context-menu"
      style={{ position: "fixed", left: pos.left, top: pos.top, width: MENU_W }}
      onKeyDown={handleMenuKeyDown}
    >
      {error && <div role="alert" className="menu-error">{error}</div>}

      <button role="menuitem" className="menu-item" onClick={() => { onClose(); onEdit("edit"); }}>
        <Pencil size={16} aria-hidden="true" />
        Edit
      </button>
      <button role="menuitem" className="menu-item" onClick={() => { onClose(); onEdit("rename"); }}>
        <Type size={16} aria-hidden="true" />
        Rename
      </button>

      <div className="menu-separator" role="separator" />

      <button role="menuitem" className="menu-item" onClick={() => run(() => doDuplicate(bot.id))}>
        <Copy size={16} aria-hidden="true" />
        Duplicate
      </button>

      <div className="menu-separator" role="separator" />

      <button role="menuitem" className="menu-item" onClick={() => run(() => doPatch(bot.id, { pinned: !bot.pinned }))}>
        {bot.pinned ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
        {bot.pinned ? "Unpin" : "Pin"}
      </button>
      <button role="menuitem" className="menu-item" onClick={() => run(() => doPatch(bot.id, { unread: !bot.unread }))}>
        {bot.unread ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
        {bot.unread ? "Mark read" : "Mark unread"}
      </button>

      <div className="menu-separator" role="separator" />

      <button
        role="menuitem"
        className="menu-item menu-item--destructive"
        onClick={() => {
          if (!window.confirm(`Delete "${bot.name}"?`)) return;
          void run(() => doDelete(bot.id));
        }}
      >
        <Trash2 size={16} aria-hidden="true" />
        Delete
      </button>
    </div>
  );
}
