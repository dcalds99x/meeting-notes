import { useEffect, useMemo, useRef } from "react";
import { findRange, toSearchable } from "../shared/evidence";

export type TranscriptTarget = {
  /** The excerpt to highlight, or null to show the text alone. */
  quote: string | null;
  /** False when the panel only follows the open item, which keeps the focus. */
  takeFocus: boolean;
};

type Props = { transcript: string; target: TranscriptTarget; onClose: () => void };

export function TranscriptPanel({ transcript, target, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const searchable = useMemo(() => toSearchable(transcript), [transcript]);
  const range = useMemo(
    () => (target.quote === null ? null : findRange(searchable, target.quote)),
    [searchable, target.quote],
  );

  // Scrolls only the panel: scrollIntoView would also move the list beside it.
  useEffect(() => {
    if (target.takeFocus) heading.current?.focus({ preventScroll: true });
    if (!body.current || !highlight.current) return;
    const offset = highlight.current.getBoundingClientRect().top - body.current.getBoundingClientRect().top;
    body.current.scrollTop += offset - body.current.clientHeight / 3;
  }, [target]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <aside className="transcript" aria-labelledby="transcript-title">
      <header>
        <h2 id="transcript-title" ref={heading} tabIndex={-1}>
          Transcript
        </h2>
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
      </header>
      {/* Focusable, so the keyboard can scroll it. */}
      <div ref={body} className="transcript-text" tabIndex={0} role="region" aria-label="Transcript text">
        {range ? (
          <>
            {transcript.slice(0, range.start)}
            <mark ref={highlight}>{transcript.slice(range.start, range.end)}</mark>
            {transcript.slice(range.end)}
          </>
        ) : (
          transcript
        )}
      </div>
    </aside>
  );
}
