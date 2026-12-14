import { useEffect, useRef, useState, type FormEvent } from "react";
import { countCharacters, MAX_TRANSCRIPT_LENGTH } from "../shared/types";
import { errorMessage } from "./api";

export function NewMeeting({ onAnalyze }: { onAnalyze: (title: string, transcript: string) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitButton = useRef<HTMLButtonElement>(null);

  // Disabling the button during the analysis drops its focus. Nothing moves if the user went elsewhere.
  useEffect(() => {
    if (error && !busy && document.activeElement === document.body) submitButton.current?.focus();
  }, [error, busy]);

  const length = countCharacters(transcript);
  const tooLong = length > MAX_TRANSCRIPT_LENGTH;

  async function submit(event: FormEvent) {
    event.preventDefault();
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
    <form className="new-meeting" onSubmit={(event) => void submit(event)}>
      <h2>New meeting</h2>
      <label>
        Title (optional)
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
      </label>
      <label>
        Transcript
        <textarea
          rows={16}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          readOnly={busy}
          aria-invalid={tooLong}
          aria-describedby="transcript-size"
          placeholder="Paste the meeting transcript here"
        />
      </label>
      <p id="transcript-size" className={tooLong ? "error-text" : "muted"}>
        {length.toLocaleString("en-US")} of {MAX_TRANSCRIPT_LENGTH.toLocaleString("en-US")} characters
        {tooLong && ". Split the text and analyze each part."}
      </p>
      <p className="notice warning">
        <strong>Note:</strong> when you analyze, the transcript text is sent to OpenAI through Codex CLI.
      </p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          ref={submitButton}
          type="submit"
          className="primary"
          disabled={busy || tooLong || transcript.trim() === ""}
        >
          {busy ? "Analyzing…" : "Analyze"}
        </button>
        <span role="status" className="muted">
          {busy && "The analysis can take a few minutes."}
        </span>
      </div>
    </form>
  );
}
