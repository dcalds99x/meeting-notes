import { useEffect, useRef, useState, type FormEvent } from "react";
import { countCharacters, MAX_TRANSCRIPT_LENGTH } from "../shared/types";
import { errorMessage } from "./api";
import { useRestoreFocus } from "./useRestoreFocus";

/** Below this the limit is far away, and the counter would only be noise. */
const SHOW_COUNT_FROM = MAX_TRANSCRIPT_LENGTH * 0.9;

type Props = {
  /** Whether this screen is the one on display. It stays mounted when it is not. */
  active: boolean;
  onAnalyze: (title: string, transcript: string) => Promise<void>;
};

export function NewMeeting({ active, onAnalyze }: Props) {
  const [title, setTitle] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rememberFocus = useRestoreFocus(busy);
  const transcriptBox = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (active) transcriptBox.current?.focus();
  }, [active]);

  const length = countCharacters(transcript);
  const tooLong = length > MAX_TRANSCRIPT_LENGTH;
  const showCount = length >= SHOW_COUNT_FROM;

  async function submit(event: FormEvent) {
    event.preventDefault();
    rememberFocus();
    setBusy(true);
    setError("");
    try {
      await onAnalyze(title, transcript);
      setTitle("");
      setTranscript("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page new-meeting">
      <a className="back" href="#/">
        Meetings
      </a>
      <h1>New meeting</h1>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Title (optional)
          <input value={title} onChange={(e) => setTitle(e.target.value)} readOnly={busy} />
        </label>
        <label className="grow">
          Transcript
          <textarea
            ref={transcriptBox}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            readOnly={busy}
            aria-invalid={tooLong}
            aria-describedby={showCount ? "transcript-size" : undefined}
          />
        </label>
        {showCount && (
          <p id="transcript-size" className={tooLong ? "error-text" : "muted"}>
            {length.toLocaleString("en-US")} of {MAX_TRANSCRIPT_LENGTH.toLocaleString("en-US")} characters
            {tooLong && ". Split the text and analyze each part."}
          </p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="submit">
          <div className="muted">
            <p>When you analyze, the text is sent to OpenAI through Codex CLI.</p>
            <p role="status">{busy && "The analysis can take a few minutes."}</p>
          </div>
          <button
            type="submit"
            className="button primary"
            disabled={busy || tooLong || transcript.trim() === ""}
          >
            {busy ? "Analyzing…" : "Analyze"}
          </button>
        </div>
      </form>
    </main>
  );
}
