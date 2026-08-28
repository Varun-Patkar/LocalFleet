import { useEffect, useRef, useState } from "react";
import type { Bot, CreateBotInput } from "../api.ts";
import { useFleetStore } from "../store.ts";

export interface NewBotDialogProps {
  onClose(): void;
  onCreated(bot: Bot): void;
  actions?: { createBotAction?(input: CreateBotInput): Promise<Bot> };
}

// Used only when engine discovery has not returned yet, so the dialog still
// offers the built-in drivers instead of an empty select.
const FALLBACK_ENGINES = [
  { engine: "lmstudio", displayName: "LM Studio" },
  { engine: "ghcp", displayName: "GitHub Copilot" },
  { engine: "fake", displayName: "Fake" },
];

export function NewBotDialog({ onClose, onCreated, actions }: NewBotDialogProps) {
  const engines = useFleetStore((s) => s.engines);
  const storeCreate = useFleetStore((s) => s.createBotAction);
  const doCreate = actions?.createBotAction ?? storeCreate;

  const choices = engines.length > 0 ? engines : FALLBACK_ENGINES;
  const [name, setName] = useState("");
  const [engine, setEngine] = useState(choices[0]?.engine ?? "");
  const [model, setModel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const selected = engines.find((e) => e.engine === engine);
  const modelOptions = selected?.models.options ?? [];

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Name is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const input: CreateBotInput = { name: trimmed, engine };
      if (model) input.model = model;
      onCreated(await doCreate(input));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-bot-title"
      className="new-bot-dialog"
    >
      <div className="new-bot-dialog__content">
        <h3 id="new-bot-title">New bot</h3>

        {error && <div role="alert" className="editor-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <label>
            Name
            <input
              ref={nameRef}
              aria-label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <label>
            Engine
            <select
              aria-label="Engine"
              value={engine}
              onChange={(e) => { setEngine(e.target.value); setModel(""); }}
            >
              {choices.map((c) => (
                <option key={c.engine} value={c.engine}>{c.displayName}</option>
              ))}
            </select>
          </label>

          {modelOptions.length > 0 && (
            <label>
              Model
              <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                <option value="">Engine default</option>
                {modelOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            </label>
          )}

          <div className="editor-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="submit" disabled={saving}>{saving ? "Creating…" : "Create bot"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
