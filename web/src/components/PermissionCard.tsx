import { useState } from "react";
import { ShieldCheck, ShieldX } from "lucide-react";

export interface PermissionRequest {
  requestId: string;
  requestType: "permission" | "question";
  tool: string;
  summary: string;
  choices?: string[];
}

export interface PermissionDecision {
  behavior: "allow" | "deny" | "answer";
  message?: string;
}

export interface PermissionCardProps {
  req: PermissionRequest;
  onDecide: (requestId: string, decision: PermissionDecision) => void;
}

export function PermissionCard({ req, onDecide }: PermissionCardProps) {
  const [answer, setAnswer] = useState("");

  return (
    <div className="permission-card">
      <div className="permission-tool">{req.tool}</div>
      <div className="permission-summary">{req.summary}</div>
      {req.requestType === "question" ? (
        <form
          className="permission-answer"
          onSubmit={(e) => {
            e.preventDefault();
            onDecide(req.requestId, { behavior: "answer", message: answer });
          }}
        >
          <input
            aria-label="answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
          />
          <button type="submit">Answer</button>
        </form>
      ) : null}
      <div className="permission-actions">
        <button type="button" onClick={() => onDecide(req.requestId, { behavior: "allow" })}>
          <ShieldCheck size={16} aria-hidden="true" />
          Allow
        </button>
        <button type="button" onClick={() => onDecide(req.requestId, { behavior: "deny" })}>
          <ShieldX size={16} aria-hidden="true" />
          Deny
        </button>
      </div>
    </div>
  );
}
