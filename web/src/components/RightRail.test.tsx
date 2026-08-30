import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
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

test("windows overlay mode clears native controls while browser mode keeps compact tabs", () => {
  const { rerender } = render(
    <RightRail botId="b1" computerApi={computerApi} titleBarOverlay />,
  );
  const overlayTabs = screen.getByRole("tablist", { name: /panel tabs/i });
  expect(overlayTabs).toHaveClass("rail-tabs--titlebar-overlay");
  expect(screen.getByRole("tab", { name: /computer/i })).toBeVisible();
  expect(screen.getByRole("tab", { name: /routines/i })).toBeVisible();

  rerender(<RightRail botId="b1" computerApi={computerApi} />);
  expect(screen.getByRole("tablist", { name: /panel tabs/i }))
    .not.toHaveClass("rail-tabs--titlebar-overlay");
});

// ── tab semantics ────────────────────────────────────────────────────────

test("each tab controls a labelled tabpanel", () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  const computerTab = screen.getByRole("tab", { name: /computer/i });
  const panel = screen.getByRole("tabpanel");

  expect(computerTab).toHaveAttribute("aria-controls", panel.id);
  expect(panel).toHaveAttribute("aria-labelledby", computerTab.id);
});

test("tabs use roving tabindex", async () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("tab", { name: /routines/i })).toHaveAttribute("tabindex", "-1");

  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: /routines/i })); });
  expect(screen.getByRole("tab", { name: /routines/i })).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("tabindex", "-1");
});

test("ArrowRight/ArrowLeft move selection and focus between tabs", async () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  const computerTab = screen.getByRole("tab", { name: /computer/i });

  await act(async () => { fireEvent.keyDown(computerTab, { key: "ArrowRight" }); });
  const routinesTab = screen.getByRole("tab", { name: /routines/i });
  expect(routinesTab).toHaveAttribute("aria-selected", "true");
  expect(document.activeElement).toBe(routinesTab);

  await act(async () => { fireEvent.keyDown(routinesTab, { key: "ArrowLeft" }); });
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("aria-selected", "true");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: /computer/i }));
});

test("Home and End jump to first and last tab", async () => {
  render(<RightRail botId="b1" computerApi={computerApi} />);
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("tab", { name: /computer/i }), { key: "End" });
  });
  expect(screen.getByRole("tab", { name: /routines/i })).toHaveAttribute("aria-selected", "true");

  await act(async () => {
    fireEvent.keyDown(screen.getByRole("tab", { name: /routines/i }), { key: "Home" });
  });
  expect(screen.getByRole("tab", { name: /computer/i })).toHaveAttribute("aria-selected", "true");
});

test("drawer close control appears only when a close handler is given", () => {
  const onCloseDrawer = vi.fn();
  const { rerender } = render(<RightRail botId="b1" computerApi={computerApi} />);
  expect(screen.queryByRole("button", { name: /close panel/i })).not.toBeInTheDocument();

  rerender(<RightRail botId="b1" computerApi={computerApi} onCloseDrawer={onCloseDrawer} />);
  fireEvent.click(screen.getByRole("button", { name: /close panel/i }));
  expect(onCloseDrawer).toHaveBeenCalled();
});

test("an approved proposal resolution refreshes the mounted routines panel", async () => {
  const fetchMock = vi.mocked(fetch);
  fetchMock.mockClear();
  const { rerender } = render(
    <RightRail botId="b1" computerApi={computerApi} routineRevision={0} />,
  );
  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: /routines/i })); });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

  rerender(<RightRail botId="b1" computerApi={computerApi} routineRevision={1} />);

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});
