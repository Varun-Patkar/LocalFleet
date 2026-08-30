import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoutineProposalEventDetails } from "@localfleet/shared";
import { RoutineProposalCard } from "./RoutineProposalCard.tsx";

const proposal: RoutineProposalEventDetails = {
  id: "proposal-1",
  botId: "bot-1",
  operation: "create",
  prompt: "Review current alerts",
  intervalMs: 90 * 60_000,
  reason: "Catch regressions early",
  status: "pending",
  createdAt: "2026-08-30T10:00:00.000Z",
};

afterEach(() => {
  cleanup();
  delete window.localfleetDesktop;
  vi.restoreAllMocks();
});

test("plain-browser mode disables proposal decisions and explains the desktop requirement accessibly", () => {
  render(<RoutineProposalCard proposal={proposal} onDecide={vi.fn()} />);

  expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Available in the LocalFleet desktop app");
});

test("shows proposal details and disables both decisions while approval is pending", async () => {
  window.localfleetDesktop = {} as never;
  let resolveDecision!: (value: RoutineProposalEventDetails) => void;
  const onDecide = vi.fn(() => new Promise<RoutineProposalEventDetails>((resolve) => { resolveDecision = resolve; }));
  render(<RoutineProposalCard proposal={proposal} onDecide={onDecide} />);

  expect(screen.getByRole("heading", { name: "Create routine" })).toBeInTheDocument();
  expect(screen.getByText("Review current alerts")).toBeInTheDocument();
  expect(screen.getByText("Every 1 hour 30 minutes")).toBeInTheDocument();
  expect(screen.getByText("Catch regressions early")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(onDecide).toHaveBeenCalledWith("approve");
  expect(screen.getByRole("button", { name: "Approving…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  resolveDecision(proposal);
  await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
});

test("keeps a pending proposal actionable and shows an inline API error", async () => {
  window.localfleetDesktop = {} as never;
  const onDecide = vi.fn().mockRejectedValue(new Error("409 proposal already approved"));
  render(<RoutineProposalCard proposal={proposal} onDecide={onDecide} />);

  fireEvent.click(screen.getByRole("button", { name: "Reject" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("409 proposal already approved");
  expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
});

test("a successful live decision immediately renders one final status without waiting for SSE", async () => {
  window.localfleetDesktop = {} as never;
  const resolved = {
    ...proposal,
    status: "approved" as const,
    decidedAt: "2026-08-30T10:01:00.000Z",
  };
  const onDecide = vi.fn().mockResolvedValue(resolved);
  render(<RoutineProposalCard proposal={proposal} onDecide={onDecide} />);

  fireEvent.click(screen.getByRole("button", { name: "Approve" }));

  expect(await screen.findByText("Approved")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Routine proposal approved");
  expect(screen.getAllByText("Approved")).toHaveLength(1);
});

test.each([
  ["approved", "Approved"],
  ["rejected", "Rejected"],
] as const)("renders final %s status without decision buttons", (status, label) => {
  render(<RoutineProposalCard proposal={{ ...proposal, status }} onDecide={vi.fn()} />);

  expect(screen.getByText(label)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
