import { useEffect, useRef, useState } from "react";
import type { EngineDescription } from "@localfleet/shared";
import type { Bot, BotPatch } from "../api.ts";
import { useFleetStore } from "../store.ts";

interface Actions {
  patchBotAction(id: string, patch: BotPatch): Promise<Bot>;
}

export interface BotEditorProps {
  bot: Bot;
  engine: EngineDescription | undefined;
  mode: "edit" | "rename";
  onClose(): void;
  actions?: Partial<Actions>;
}

export function BotEditor({ bot, engine, mode, onClose, actions }: BotEditorProps) {
  const storePatch = useFleetStore((s) => s.patchBotAction);
  const doPatch = actions?.patchBotAction ?? storePatch;

  const [name, setName] = useState(bot.name);
  const [model, setModel] = useState(bot.model ?? engine?.models.default ?? "");
  const [system, setSystem] = useState(bot.system ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    if (mode === "edit") nameRef.current?.select();
  }, [mode]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const patch: BotPatch = {};
    if (name !== bot.name) patch.name = name;
    if (mode === "edit") {
      const originalModel = bot.model ?? engine?.models.default ?? "";
      if (model !== originalModel) patch.model = model;
      const originalSystem = bot.system ?? "";
      if (system !== originalSystem) patch.system = system;
    }
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await doPatch(bot.id, patch);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog open aria-labelledby="bot-editor-title" className="bot-editor">
      <h3 id="bot-editor-title">{mode === "rename" ? "Rename bot" : "Edit bot"}</h3>

      {error && <div role="alert" className="editor-error">{error}</div>}

      <form onSubmit={handleSave}>
        <label>
          Name
          <input
            ref={nameRef}
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>

        {mode === "edit" && (
          <>
            <label>
              Model
              <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                {(engine?.models.options ?? []).map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            </label>

            <label>
              System prompt
              <textarea
                aria-label="System prompt"
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                rows={4}
              />
            </label>
          </>
        )}

        <div className="editor-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </dialog>
  );
}
