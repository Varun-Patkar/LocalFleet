import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { Composer } from "./Composer.tsx";

test("send button is disabled with whitespace-only text", () => {
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i) as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "   \n  " } });
  expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
});

test("send button is disabled when botId is null", () => {
  render(<Composer botId={null} />);
  expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
});

test("send button is enabled with non-empty trimmed text", () => {
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i);
  fireEvent.change(textarea, { target: { value: "hello" } });
  expect(screen.getByRole("button", { name: /send/i })).not.toBeDisabled();
});

test("Enter sends the message and clears input", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ turnId: "t1" }) }) as typeof fetch,
  );
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i);
  fireEvent.change(textarea, { target: { value: "hi" } });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter" }); });
  expect((textarea as HTMLTextAreaElement).value).toBe("");
});

test("Shift+Enter does not send", () => {
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i);
  fireEvent.change(textarea, { target: { value: "hi" } });
  fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
  expect((textarea as HTMLTextAreaElement).value).toBe("hi");
});

test("textarea starts with rows=1", () => {
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i);
  expect(textarea).toHaveAttribute("rows", "1");
});
