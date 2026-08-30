import { useEffect, useState } from "react";
import { CalendarClock, Check, X } from "lucide-react";
import type { RoutineProposalEventDetails } from "@localfleet/shared";
import { hasDesktopRoutineAuthority } from "../api.ts";

export interface RoutineProposalCardProps {
  proposal: RoutineProposalEventDetails;
  onDecide(decision: "approve" | "reject"): Promise<RoutineProposalEventDetails>;
}

function operationTitle(operation: RoutineProposalEventDetails["operation"]): string {
  return `${operation[0].toUpperCase()}${operation.slice(1)} routine`;
}

export function formatRoutineInterval(intervalMs: number | undefined): string | undefined {
  if (intervalMs === undefined) return undefined;
  const totalMinutes = Math.round(intervalMs / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [
    ...(days ? [`${days} ${days === 1 ? "day" : "days"}`] : []),
    ...(hours ? [`${hours} ${hours === 1 ? "hour" : "hours"}`] : []),
    ...(minutes ? [`${minutes} ${minutes === 1 ? "minute" : "minutes"}`] : []),
  ];
  return `Every ${parts.join(" ") || "less than a minute"}`;
}

export function RoutineProposalCard({ proposal, onDecide }: RoutineProposalCardProps) {
  const desktopAuthority = hasDesktopRoutineAuthority();
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(proposal);
  const [liveMessage, setLiveMessage] = useState<string | null>(null);
  useEffect(() => setCurrent(proposal), [proposal]);
  const interval = formatRoutineInterval(current.intervalMs);

  async function decide(decision: "approve" | "reject") {
    setPending(decision);
    setError(null);
    try {
      const resolved = await onDecide(decision);
      setCurrent(resolved);
      setLiveMessage(`Routine proposal ${resolved.status}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(null);
    }
  }

  return (
    <article className={`routine-proposal routine-proposal--${current.status}`} aria-labelledby={`proposal-${current.id}`}>
      <header className="routine-proposal__header">
        <span className="routine-proposal__icon" aria-hidden="true">
          <CalendarClock size={17} />
        </span>
        <div>
          <p className="routine-proposal__eyebrow">Routine proposal</p>
          <h3 id={`proposal-${current.id}`}>{operationTitle(current.operation)}</h3>
        </div>
        {current.status !== "pending" && (
          <span className={`routine-proposal__status routine-proposal__status--${current.status}`}>
            {current.status === "approved" ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
            {current.status === "approved" ? "Approved" : "Rejected"}
          </span>
        )}
      </header>
      {current.prompt && <p className="routine-proposal__prompt">{current.prompt}</p>}
      {interval && <p className="routine-proposal__interval">{interval}</p>}
      {current.reason && (
        <p className="routine-proposal__reason"><span>Reason</span>{current.reason}</p>
      )}
      {current.status === "pending" && (
        <div className="routine-proposal__actions" aria-busy={pending !== null}>
          <button type="button" className="proposal-button proposal-button--approve" disabled={!desktopAuthority || pending !== null} onClick={() => void decide("approve")}>
            <Check size={15} aria-hidden="true" />
            {pending === "approve" ? "Approving…" : "Approve"}
          </button>
          <button type="button" className="proposal-button proposal-button--reject" disabled={!desktopAuthority || pending !== null} onClick={() => void decide("reject")}>
            <X size={15} aria-hidden="true" />
            {pending === "reject" ? "Rejecting…" : "Reject"}
          </button>
        </div>
      )}
      {current.status === "pending" && !desktopAuthority && (
        <p className="routine-proposal__desktop-only" role="status">Available in the LocalFleet desktop app</p>
      )}
      {error && <p className="routine-proposal__error" role="alert">{error}</p>}
      {liveMessage && <p className="visually-hidden" role="status" aria-live="polite">{liveMessage}</p>}
    </article>
  );
}
