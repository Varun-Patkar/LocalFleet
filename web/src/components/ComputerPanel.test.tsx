import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ComputerPanel } from "./ComputerPanel.tsx";

test("requests a computer and shows the viewer iframe", async () => {
  const api = { startComputer: vi.fn().mockResolvedValue({ viewerUrl: "http://127.0.0.1:6900" }), setControl: vi.fn() };
  render(<ComputerPanel botId="bot-1" api={api as any} />);
  fireEvent.click(screen.getByText(/Start computer/i));
  await waitFor(() => expect(screen.getByTitle("bot-1 desktop")).toBeTruthy());
});
