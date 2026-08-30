import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  createRoutine,
  deleteRoutine,
  hasDesktopRoutineAuthority,
  listRoutines,
  type Routine,
} from "../api.ts";

export interface RoutinesProps {
  botId: string;
  refreshKey?: number;
}

export function Routines({ botId, refreshKey = 0 }: RoutinesProps) {
  const desktopAuthority = hasDesktopRoutineAuthority();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [prompt, setPrompt] = useState("");
  const [intervalMin, setIntervalMin] = useState(60);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const requestGeneration = useRef(0);

  async function refresh(): Promise<void> {
    const generation = ++requestGeneration.current;
    try {
      const next = await listRoutines(botId);
      if (generation !== requestGeneration.current) return;
      setRoutines(next);
      setRefreshError(null);
    } catch (error) {
      if (generation !== requestGeneration.current) return;
      setRefreshError(error instanceof Error ? error.message : String(error));
    }
  }

  useEffect(() => {
    void refresh();
    return () => { requestGeneration.current += 1; };
  }, [botId, refreshKey]);

  async function add(): Promise<void> {
    if (!prompt.trim()) return;
    await createRoutine(botId, { prompt, intervalMs: intervalMin * 60_000 });
    setPrompt("");
    await refresh();
  }

  async function remove(id: string): Promise<void> {
    await deleteRoutine(id);
    await refresh();
  }

  return (
    <section className="routines">
      <h3>Routines</h3>
      {refreshError && <p className="routines-error" role="alert">{refreshError}</p>}
      <ul>
        {routines.map((r) => (
          <li key={r.id}>
            <span>
              {r.prompt} · every {Math.round(r.intervalMs / 60_000)}m
            </span>
            <button type="button" disabled={!desktopAuthority} onClick={() => void remove(r.id)} aria-label="Delete routine">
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
        <button type="button" disabled={!desktopAuthority} onClick={() => void add()} aria-label="Add routine">
          <Plus size={16} aria-hidden="true" />
          Add
        </button>
      </div>
      {!desktopAuthority && <p className="routines-desktop-only" role="status">Available in the LocalFleet desktop app</p>}
    </section>
  );
}
