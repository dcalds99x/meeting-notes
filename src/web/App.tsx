import { useCallback, useEffect, useRef, useState } from "react";
import type { Meeting, MeetingList } from "../shared/types";
import { api, errorMessage } from "./api";
import { MeetingView } from "./MeetingView";
import { NewMeeting } from "./NewMeeting";

const formatDate = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

export function App() {
  const [list, setList] = useState<MeetingList>({ meetings: [], unreadable: [] });
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [analyzedId, setAnalyzedId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Counts navigations, so a slow answer never replaces what the user opened later.
  const navigation = useRef(0);
  // Set as soon as the user asks for a view, before the meeting loads.
  const view = useRef<"form" | "meeting">("form");

  const refreshList = useCallback(async () => {
    try {
      setList(await api.list());
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => void refreshList(), [refreshList]);

  function openNew() {
    navigation.current++;
    view.current = "form";
    setError("");
    setNotice("");
    setMeeting(null);
  }

  async function open(id: string) {
    const current = ++navigation.current;
    const previousView = view.current;
    view.current = "meeting";
    setError("");
    setNotice("");
    setAnalyzedId("");
    try {
      const loaded = await api.get(id);
      if (current === navigation.current) setMeeting(loaded);
    } catch (cause) {
      if (current !== navigation.current) return;
      view.current = previousView;
      setError(errorMessage(cause));
    }
  }

  async function analyze(title: string, transcript: string) {
    const created = await api.analyze(title, transcript);
    if (view.current === "form") {
      view.current = "meeting";
      setAnalyzedId(created.id);
      setMeeting(created);
    } else {
      setNotice(`Analysis finished. “${created.title}” is in Saved meetings.`);
    }
    void refreshList();
  }

  return (
    <div className="layout">
      <aside>
        <h1>Meeting Notes</h1>
        <button type="button" className="primary" onClick={openNew}>
          New meeting
        </button>
        <nav aria-label="Saved meetings">
          <h2>Saved meetings</h2>
          {list.meetings.length === 0 && <p className="muted">No saved meetings.</p>}
          <ul>
            {list.meetings.map(({ id, title, createdAt }) => (
              <li key={id}>
                <button
                  type="button"
                  className="meeting-link"
                  aria-current={meeting?.id === id ? "page" : undefined}
                  onClick={() => void open(id)}
                >
                  <span>{title}</span>
                  <small>{formatDate(createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
          {list.unreadable.length > 0 && (
            <div className="notice warning">
              <p>Files that could not be read:</p>
              <ul>
                {list.unreadable.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </div>
          )}
        </nav>
      </aside>
      <main>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <p role="status" className={notice && "notice"}>
          {notice}
        </p>
        {/* Stays mounted, so the pasted text survives a visit to another meeting. */}
        <div hidden={meeting !== null}>
          <NewMeeting onAnalyze={analyze} />
        </div>
        {meeting && <MeetingView key={meeting.id} initial={meeting} focusTitle={meeting.id === analyzedId} />}
      </main>
    </div>
  );
}
