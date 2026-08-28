import { useRef, useState, useCallback } from "react";
import { Send } from "lucide-react";
import { sendTurn } from "../api.ts";

export interface ComposerProps {
  botId: string | null;
}

/** Auto-grow height for the composer textarea, capped at the CSS max-height. */
export const COMPOSER_MAX_HEIGHT = 160;

export function computeComposerHeight(scrollHeight: number): number {
  return Math.min(scrollHeight, COMPOSER_MAX_HEIGHT);
}

export function Composer({ botId }: ComposerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${computeComposerHeight(el.scrollHeight)}px`;
  }, []);

  async function onSend() {
    const draft = text;
    const trimmed = draft.trim();
    if (!trimmed || !botId || sending) return;
    setText("");
    setError(null);
    setSending(true);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    try {
      await sendTurn(botId, trimmed);
    } catch (e) {
      // Never drop what the user typed: put the draft back with the reason.
      setText(draft);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void onSend();
    }
  }

  return (
    <div className="composer">
      {error ? (
        <p className="composer-error" role="alert">
          Could not send message: {error}
        </p>
      ) : null}
      <textarea
        ref={textareaRef}
        className="composer-input"
        placeholder={botId ? "Message bot" : "Select a bot to start"}
        value={text}
        disabled={!botId}
        onChange={(e) => {
          setText(e.target.value);
          adjustHeight();
        }}
        onKeyDown={onKeyDown}
        rows={1}
      />
      <button
        className="send"
        onClick={() => void onSend()}
        disabled={!botId || !text.trim()}
        aria-label="Send"
      >
        <Send size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
