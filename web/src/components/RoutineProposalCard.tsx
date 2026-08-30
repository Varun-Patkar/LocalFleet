import { useState } from "react";
import { CalendarClock, Check, X } from "lucide-react";
import type { RoutineProposalEventDetails } from "@localfleet/shared";

export interface RoutineProposalCardProps {
  proposal: RoutineProposalEventDetails;
  onDecide(decision: "approve" | "reject"): Promise<void>;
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
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const interval = formatRoutineInterval(proposal.intervalMs);

  async function decide(decision: "approve" | "reject") {
    setPending(decision);
    setError(null);
    try {
      await onDecide(decision);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(null);
    }
  }

  return (
    <article className={`routine-proposal routine-proposal--${proposal.status}`} aria-labelledby={`proposal-${proposal.id}`}>
      <header className="routine-proposal__header">
        <span className="routine-proposal__icon" aria-hidden="true">
          <CalendarClock size={17} />
        </span>
        <div>
          <p className="routine-proposal__eyebrow">Routine proposal</p>
          <h3 id={`proposal-${proposal.id}`}>{operationTitle(proposal.operation)}</h3>
        </div>
        {proposal.status !== "pending" && (
          <span className={`routine-proposal__status routine-proposal__status--${proposal.status}`}>
            {proposal.status === "approved" ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
            {proposal.status === "approved" ? "Approved" : "Rejected"}
          </span>
        )}
      </header>
      {proposal.prompt && <p className="routine-proposal__prompt">{proposal.prompt}</p>}
      {interval && <p className="routine-proposal__interval">{interval}</p>}
      {proposal.reason && (
        <p className="routine-proposal__reason"><span>Reason</span>{proposal.reason}</p>
      )}
      {proposal.status === "pending" && (
        <div className="routine-proposal__actions" aria-busy={pending !== null}>
          <button type="button" className="proposal-button proposal-button--approve" disabled={pending !== null} onClick={() => void decide("approve")}>
            <Check size={15} aria-hidden="true" />
            {pending === "approve" ? "Approving…" : "Approve"}
          </button>
          <button type="button" className="proposal-button proposal-button--reject" disabled={pending !== null} onClick={() => void decide("reject")}>
            <X size={15} aria-hidden="true" />
            {pending === "reject" ? "Rejecting…" : "Reject"}
          </button>
        </div>
      )}
      {error && <p className="routine-proposal__error" role="alert">{error}</p>}
    </article>
  );
}
