interface LocalFleetDesktopBridge {
  createRoutine(
    botId: string,
    input: { prompt: string; intervalMs: number },
  ): Promise<import("./api.ts").Routine>;
  deleteRoutine(routineId: string): Promise<{ ok: boolean }>;
  decideRoutineProposal(
    botId: string,
    proposalId: string,
    decision: "approve" | "reject",
  ): Promise<{
    proposal: import("@localfleet/shared").RoutineProposalEventDetails;
    event: import("@localfleet/shared").RuntimeEvent;
    replayed: boolean;
  }>;
}

interface Window {
  localfleetDesktop?: LocalFleetDesktopBridge;
}