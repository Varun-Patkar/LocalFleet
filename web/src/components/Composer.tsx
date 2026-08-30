import { useRef, useState, useCallback, useEffect } from "react";
import { Send, StepForward, ListPlus, ImagePlus, X } from "lucide-react";
import { sendTurn, steerTurn, uploadAttachment } from "../api.ts";

export interface ComposerProps {
  botId: string | null;
  /** True while the bot is generating — switches Enter to steer, Alt+Enter to queue. */
  generating?: boolean;
  /** True when the bot's model accepts images — enables paste/upload. */
  vision?: boolean;
}

interface Attachment {
  id: string;
  mimeType: string;
  previewUrl: string;
}

/** Auto-grow height for the composer textarea, capped at the CSS max-height. */
export const COMPOSER_MAX_HEIGHT = 160;

export function computeComposerHeight(scrollHeight: number): number {
  return Math.min(scrollHeight, COMPOSER_MAX_HEIGHT);
}

/** Strip the `data:<mime>;base64,` prefix a FileReader data URL carries. */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("could not read file"));
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export function Composer({ botId, generating = false, vision = false }: ComposerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<{ text: string; attachmentIds: string[] } | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${computeComposerHeight(el.scrollHeight)}px`;
  }, []);

  const resetInput = useCallback(() => {
    setText("");
    setError(null);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments((current) => {
      for (const a of current) URL.revokeObjectURL(a.previewUrl);
      return [];
    });
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((current) => {
      const gone = current.find((a) => a.id === id);
      if (gone) URL.revokeObjectURL(gone.previewUrl);
      return current.filter((a) => a.id !== id);
    });
  }, []);

  const addFiles = useCallback(
    async (files: File[]) => {
      if (!botId || !vision) return;
      for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        const previewUrl = URL.createObjectURL(file);
        try {
          const dataBase64 = await readAsBase64(file);
          const { id, mimeType } = await uploadAttachment(botId, file.type, dataBase64);
          setAttachments((current) => [...current, { id, mimeType, previewUrl }]);
        } catch (e) {
          URL.revokeObjectURL(previewUrl);
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    },
    [botId, vision],
  );

  const deliver = useCallback(
    async (botTarget: string, draft: string, attachmentIds: string[], mode: "send" | "steer") => {
      setSending(true);
      try {
        if (mode === "steer") await steerTurn(botTarget, draft, attachmentIds);
        else await sendTurn(botTarget, draft, attachmentIds);
      } catch (e) {
        setText(draft);
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSending(false);
      }
    },
    [],
  );

  // Send a queued message as soon as the running turn finishes.
  useEffect(() => {
    if (!generating && queued && botId) {
      const payload = queued;
      setQueued(null);
      void deliver(botId, payload.text, payload.attachmentIds, "send");
    }
  }, [generating, queued, botId, deliver]);

  const hasText = Boolean(text.trim());
  const hasContent = hasText || attachments.length > 0;

  async function onSend() {
    const draft = text;
    const trimmed = draft.trim();
    const attachmentIds = attachments.map((a) => a.id);
    if ((!trimmed && attachmentIds.length === 0) || !botId || sending) return;
    resetInput();
    clearAttachments();
    // While idle, a normal turn; while generating, interrupt and resend now.
    await deliver(botId, trimmed, attachmentIds, generating ? "steer" : "send");
  }

  function onQueue() {
    const trimmed = text.trim();
    const attachmentIds = attachments.map((a) => a.id);
    if ((!trimmed && attachmentIds.length === 0) || !botId) return;
    if (!generating) {
      // Nothing to queue behind — just send.
      void onSend();
      return;
    }
    resetInput();
    clearAttachments();
    setQueued({ text: trimmed, attachmentIds });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && e.altKey) {
      e.preventDefault();
      onQueue();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void onSend();
    }
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!vision) return;
    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
    }
  }

  return (
    <div className="composer">
      {error ? (
        <p className="composer-error" role="alert">
          Could not send message: {error}
        </p>
      ) : null}
      {queued ? (
        <p className="composer-queued" role="status">
          Queued — will send when the current reply finishes.
        </p>
      ) : null}
      {attachments.length > 0 ? (
        <div className="composer-attachments">
          {attachments.map((a) => (
            <div key={a.id} className="composer-thumb">
              <img src={a.previewUrl} alt="attachment preview" />
              <button
                type="button"
                className="composer-thumb-remove"
                onClick={() => removeAttachment(a.id)}
                aria-label="Remove image"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {vision ? (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            void addFiles(files);
            e.target.value = "";
          }}
        />
      ) : null}
      {vision ? (
        <button
          type="button"
          className="compose-action attach"
          onClick={() => fileInputRef.current?.click()}
          disabled={!botId}
          aria-label="Attach image"
          title="Attach image"
        >
          <ImagePlus size={18} aria-hidden="true" />
        </button>
      ) : null}
      <textarea
        ref={textareaRef}
        className="composer-input"
        placeholder={
          botId ? (generating ? "Steer (Enter) or queue (Alt+Enter)…" : "Message bot") : "Select a bot to start"
        }
        value={text}
        disabled={!botId}
        onChange={(e) => {
          setText(e.target.value);
          adjustHeight();
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        rows={1}
      />
      {generating ? (
        <div className="composer-actions">
          <button
            className="compose-action steer"
            onClick={() => void onSend()}
            disabled={!botId || !hasContent}
            aria-label="Steer (interrupt and send now)"
            title="Steer — interrupt and send now (Enter)"
          >
            <StepForward size={18} aria-hidden="true" />
          </button>
          <button
            className="compose-action queue"
            onClick={() => onQueue()}
            disabled={!botId || !hasContent}
            aria-label="Queue (send after current reply)"
            title="Queue — send after current reply (Alt+Enter)"
          >
            <ListPlus size={18} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <button
          className="send"
          onClick={() => void onSend()}
          disabled={!botId || !hasContent}
          aria-label="Send"
        >
          <Send size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
