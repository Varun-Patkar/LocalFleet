import { useState } from "react";
import { sendTurn } from "../api.ts";

export interface ComposerProps {
  botId: string | null;
}

export function Composer({ botId }: ComposerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function onSend() {
    const trimmed = text.trim();
    if (!trimmed || !botId || sending) return;
    setText(""); // optimistic clear
    setSending(true);
    try {
      await sendTurn(botId, trimmed);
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
      <textarea
        className="composer-input"
        placeholder={botId ? "Message bot" : "Select a bot to start"}
        value={text}
        disabled={!botId}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
      />
      <button className="send" onClick={() => void onSend()} disabled={!botId || !text.trim()}>
        Send
      </button>
    </div>
  );
}
