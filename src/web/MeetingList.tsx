import { useEffect, useRef } from "react";
import type { MeetingList as List } from "../shared/types";

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (date.toDateString() !== new Date().toDateString()) return date.toLocaleDateString("en-US", { dateStyle: "medium" });
  return `Today, ${date.toLocaleTimeString("en-US", { timeStyle: "short" })}`;
}

/** `list` is null until the first answer arrives. */
export function MeetingList({ list, focusTitle }: { list: List | null; focusTitle: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusTitle) heading.current?.focus();
  }, []);

  return (
    <main className="page">
      <header className="head">
        <h1 ref={heading} tabIndex={-1}>
          Meetings
        </h1>
        <a className="button primary" href="#/new">
          New meeting
        </a>
      </header>
      {list?.meetings.length === 0 && <p className="muted empty">No saved meetings.</p>}
      <ul className="lines meetings" aria-label="Saved meetings">
        {list?.meetings.map(({ id, title, createdAt }) => (
          <li key={id}>
            <a className="line" href={`#/${id}`}>
              <span className="name">{title}</span>{" "}
              <time className="meta" dateTime={createdAt}>
                {formatDate(createdAt)}
              </time>
            </a>
          </li>
        ))}
      </ul>
      {list !== null && list.unreadable.length > 0 && (
        <section className="muted unreadable">
          <h2>Files that could not be read</h2>
          <ul>
            {list.unreadable.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
