import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createRoutine, deleteRoutine, listRoutines, type Routine } from "../api.ts";

export interface RoutinesProps {
  botId: string;
  refreshKey?: number;
}

export function Routines({ botId, refreshKey = 0 }: RoutinesProps) {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [prompt, setPrompt] = useState("");
  const [intervalMin, setIntervalMin] = useState(60);

  function refresh(): void {
    void listRoutines(botId).then(setRoutines);
  }

  useEffect(refresh, [botId, refreshKey]);

  async function add(): Promise<void> {
    if (!prompt.trim()) return;
    await createRoutine(botId, { prompt, intervalMs: intervalMin * 60_000 });
    setPrompt("");
    refresh();
  }

  async function remove(id: string): Promise<void> {
    await deleteRoutine(id);
    refresh();
  }

  return (
    <section className="routines">
      <h3>Routines</h3>
      <ul>
        {routines.map((r) => (
          <li key={r.id}>
            <span>
              {r.prompt} · every {Math.round(r.intervalMs / 60_000)}m
            </span>
            <button type="button" onClick={() => void remove(r.id)} aria-label="Delete routine">
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="routine-form">
        <input
          placeholder="Prompt to run"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <input
          type="number"
          min={1}
          value={intervalMin}
          onChange={(e) => setIntervalMin(Number(e.target.value))}
        />
        <span>min</span>
        <button type="button" onClick={() => void add()} aria-label="Add routine">
          <Plus size={16} aria-hidden="true" />
          Add
        </button>
      </div>
    </section>
  );
}
