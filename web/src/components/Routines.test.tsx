import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Routines } from "./Routines.tsx";

const api = vi.hoisted(() => ({
  listRoutines: vi.fn(),
  createRoutine: vi.fn(),
  deleteRoutine: vi.fn(),
}));

vi.mock("../api.ts", () => api);

beforeEach(() => {
  api.listRoutines.mockReset();
  api.createRoutine.mockReset();
  api.deleteRoutine.mockReset();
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
