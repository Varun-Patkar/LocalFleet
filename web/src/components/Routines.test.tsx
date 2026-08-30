import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Routines } from "./Routines.tsx";

const api = vi.hoisted(() => ({
  listRoutines: vi.fn(),
  createRoutine: vi.fn(),
  deleteRoutine: vi.fn(),
  hasDesktopRoutineAuthority: vi.fn(() => true),
}));

vi.mock("../api.ts", () => api);

beforeEach(() => {
  api.listRoutines.mockReset();
  api.createRoutine.mockReset();
  api.deleteRoutine.mockReset();
  api.hasDesktopRoutineAuthority.mockReset();
  api.hasDesktopRoutineAuthority.mockReturnValue(true);
});

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const oldRoutine = { id: "old", botId: "b1", prompt: "Old snapshot", intervalMs: 60_000, lastRunAt: 0 };
const approvedRoutine = { id: "new", botId: "b1", prompt: "Approved routine", intervalMs: 120_000, lastRunAt: 0 };

test("an older routines response cannot overwrite the approved-resolution refresh", async () => {
  const oldRequest = deferred<typeof oldRoutine[]>();
  const approvedRefresh = deferred<typeof approvedRoutine[]>();
  api.listRoutines.mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(approvedRefresh.promise);

  const view = render(<Routines botId="b1" refreshKey={0} />);
  view.rerender(<Routines botId="b1" refreshKey={1} />);

  approvedRefresh.resolve([approvedRoutine]);
  expect(await screen.findByText(/Approved routine/)).toBeInTheDocument();
  oldRequest.resolve([oldRoutine]);

  await waitFor(() => expect(screen.queryByText(/Old snapshot/)).not.toBeInTheDocument());
  expect(screen.getByText(/Approved routine/)).toBeInTheDocument();
});

test("the latest routines refresh failure is surfaced accessibly", async () => {
  api.listRoutines.mockRejectedValue(new Error("Could not refresh routines"));
  render(<Routines botId="b1" refreshKey={0} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh routines");
});

test("plain-browser mode disables routine mutations and explains the desktop requirement accessibly", async () => {
  api.hasDesktopRoutineAuthority.mockReturnValue(false);
  api.listRoutines.mockResolvedValue([oldRoutine]);
  render(<Routines botId="b1" />);

  expect(await screen.findByText(/Old snapshot/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add routine" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Delete routine" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Available in the LocalFleet desktop app");
});
