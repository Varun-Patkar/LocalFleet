import { useEffect, useMemo, useRef, useState } from "react";
import type { Bot, CreateBotInput } from "../api.ts";
import { useFleetStore } from "../store.ts";

export interface NewBotDialogProps {
  onClose(): void;
  onCreated(bot: Bot): void;
  actions?: { createBotAction?(input: CreateBotInput): Promise<Bot> };
}

export function NewBotDialog({ onClose, onCreated, actions }: NewBotDialogProps) {
  const engines = useFleetStore((s) => s.engines);
  const storeCreate = useFleetStore((s) => s.createBotAction);
  const doCreate = actions?.createBotAction ?? storeCreate;

  // Only engines the harness has actually detected can back a new bot.
  const choices = useMemo(() => engines.filter((e) => e.state === "available"), [engines]);
  const [name, setName] = useState("");
  const [engine, setEngine] = useState(choices[0]?.engine ?? "");
  const [model, setModel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const selected = choices.find((e) => e.engine === engine);
  const modelOptions = selected?.models.options ?? [];

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  // A refresh can retire the selected engine; fall back to the first available.
  useEffect(() => {
    if (choices.length === 0) {
      if (engine !== "") {
        setEngine("");
        setModel("");
      }
      return;
    }
    if (!choices.some((c) => c.engine === engine)) {
      setEngine(choices[0].engine);
      setModel("");
    }
  }, [choices, engine]);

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
    if (!engine) {
      setError("No provider is available yet.");
      return;
    }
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

        {choices.length === 0 && (
          <div role="status" className="editor-empty">
            No providers are available yet. Open Settings to configure LM Studio, an
            OpenAI-compatible endpoint, or install and sign in to the GitHub Copilot CLI.
          </div>
        )}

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

          {choices.length > 0 && (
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
          )}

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
            <button type="submit" disabled={saving || choices.length === 0}>
              {saving ? "Creating…" : "Create bot"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
