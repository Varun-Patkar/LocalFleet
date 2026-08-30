import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { Composer, computeComposerHeight, COMPOSER_MAX_HEIGHT } from "./Composer.tsx";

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

test("a failed send restores the draft and shows an inline error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: false, status: 503, statusText: "Service Unavailable" }) as typeof fetch,
  );
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i) as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "keep me" } });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter" }); });

  expect(textarea.value).toBe("keep me");
  expect(screen.getByRole("alert")).toHaveTextContent(/503/);
});

test("a later successful send clears the inline error", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 503, statusText: "Service Unavailable" })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ turnId: "t1" }) });
  vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i) as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: "keep me" } });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter" }); });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter" }); });

  expect(textarea.value).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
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

// ── auto-grow height (pure; jsdom does not lay out text) ─────────────────

test("computeComposerHeight grows with content", () => {
  expect(computeComposerHeight(24)).toBe(24);
  expect(computeComposerHeight(90)).toBe(90);
  expect(computeComposerHeight(159)).toBe(159);
});

test("computeComposerHeight caps at the CSS maximum of 160px", () => {
  expect(COMPOSER_MAX_HEIGHT).toBe(160);
  expect(computeComposerHeight(160)).toBe(160);
  expect(computeComposerHeight(400)).toBe(160);
});

test("typing applies the computed height to the textarea", () => {
  render(<Composer botId="b1" />);
  const textarea = screen.getByPlaceholderText(/message/i) as HTMLTextAreaElement;
  Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 400 });

  fireEvent.change(textarea, { target: { value: "a\nb\nc\nd\ne\nf\ng\nh\ni\nj" } });

  expect(textarea.style.height).toBe(`${COMPOSER_MAX_HEIGHT}px`);
});

// ── steer / queue while generating ───────────────────────────────────────

test("while generating, Enter steers via the steer endpoint", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ turnId: "t1" }) });
  vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  render(<Composer botId="b1" generating />);
  const textarea = screen.getByPlaceholderText(/steer/i);
  fireEvent.change(textarea, { target: { value: "actually, use metric" } });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter" }); });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toContain("/threads/b1/steer");
  expect((textarea as HTMLTextAreaElement).value).toBe("");
});

test("while generating, Alt+Enter queues and sends after the turn finishes", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ turnId: "t1" }) });
  vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  const { rerender } = render(<Composer botId="b1" generating />);
  const textarea = screen.getByPlaceholderText(/steer/i);
  fireEvent.change(textarea, { target: { value: "and translate it" } });
  await act(async () => { fireEvent.keyDown(textarea, { key: "Enter", altKey: true }); });

  // Queued — nothing sent yet, input cleared, status shown.
  expect(fetchMock).not.toHaveBeenCalled();
  expect((textarea as HTMLTextAreaElement).value).toBe("");
  expect(screen.getByRole("status")).toHaveTextContent(/queued/i);

  // Turn finishes → the queued message is sent as a normal turn.
  await act(async () => { rerender(<Composer botId="b1" generating={false} />); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toContain("/threads/b1/turns");
});

test("while generating, steer and queue buttons are shown", () => {
  render(<Composer botId="b1" generating />);
  fireEvent.change(screen.getByPlaceholderText(/steer/i), { target: { value: "hi" } });
  expect(screen.getByRole("button", { name: /steer/i })).not.toBeDisabled();
  expect(screen.getByRole("button", { name: /queue/i })).not.toBeDisabled();
});

// ── image attachments (vision) ───────────────────────────────────────────

test("the attach-image button appears only when the model is vision-capable", () => {
  const { rerender } = render(<Composer botId="b1" />);
  expect(screen.queryByRole("button", { name: /attach image/i })).toBeNull();
  rerender(<Composer botId="b1" vision />);
  expect(screen.getByRole("button", { name: /attach image/i })).toBeInTheDocument();
});

test("selecting an image uploads it and shows a preview thumbnail", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ id: "att1", mimeType: "image/png" }) });
  vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
  const { container } = render(<Composer botId="b1" vision />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["png-bytes"], "shot.png", { type: "image/png" });

  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toContain("/threads/b1/attachments");
  expect(await screen.findByAltText(/attachment preview/i)).toBeInTheDocument();
});
