import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { RightRail } from "./RightRail.tsx";

vi.stubGlobal(
  "fetch",
  vi.fn().mockResolvedValue({ ok: true, json: async () => [] }) as typeof fetch,
);

const computerApi = {
  startComputer: vi.fn().mockResolvedValue({ viewerUrl: "http://127.0.0.1:6900" }),
  setControl: vi.fn(),
};

test("renders computer tab active by default", () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText(/start computer/i)).toBeInTheDocument();
});

test("clicking routines tab shows routines panel and hides computer", async () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: /routines/i })); });
  expect(screen.getByRole("tab", { name: /routines/i })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("aria-selected", "false");
  expect(screen.queryByText(/start computer/i)).not.toBeInTheDocument();
});

test("only one panel is visible at a time", async () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  expect(screen.getByText(/start computer/i)).toBeInTheDocument();

  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: /routines/i })); });
  expect(screen.queryByText(/start computer/i)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: /computer/i }));
  expect(screen.getByText(/start computer/i)).toBeInTheDocument();
});

test("right rail root has stable rail class", () => {
  const { container } = render(<RightRail botId="b1" computerApi={computerApi} />);
  const rail = container.querySelector(".right-rail");
  expect(rail).toBeInTheDocument();
});
