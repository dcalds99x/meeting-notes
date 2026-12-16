import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MEETING_ID, type Meeting, type MeetingList as List } from "../shared/types";
import { api, errorMessage } from "./api";
import { MeetingList } from "./MeetingList";
import { MeetingView } from "./MeetingView";
import { NewMeeting } from "./NewMeeting";

/** The screen is in the address, so reload, back and forward work: #/, #/new or #/<meeting id>. */
type Route = { screen: "list" | "new" } | { screen: "meeting"; id: string };

function readRoute(address = location.hash): Route {
  const path = address.replace(/^#\/?/, "");
  if (path === "") return { screen: "list" };
  return path === "new" ? { screen: "new" } : { screen: "meeting", id: path };
}

export function App() {
  const [route, setRoute] = useState(readRoute);
  const [list, setList] = useState<List | null>(null);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<ReactNode>(null);
  /** True while the transcript covers the whole screen. */
  const [covered, setCovered] = useState(false);
  /** The open forms with changes that were not saved. */
  const dirty = useRef(new Set<object>());
  const hash = useRef(location.hash);
  /** True after the first navigation: a page that has just loaded keeps the browser's own focus. */
  const navigated = useRef(false);
  /** The titles of the meetings deleted in this session, by id, so their older history entries open the list. */
  const deletedTitles = useRef(new Map<string, string>());

  const confirmLeave = useCallback(() => dirty.current.size === 0 || window.confirm("Discard your unsaved changes?"), []);

  useEffect(() => {
    function onHashChange() {
      if (location.hash === hash.current) return;
      if (!confirmLeave()) {
        history.pushState(null, "", hash.current || "#/");
        return;
      }
      navigated.current = true;
      let next = readRoute();
      const deletedTitle = next.screen === "meeting" ? deletedTitles.current.get(next.id) : undefined;
      if (deletedTitle !== undefined) {
        // An older entry of a deleted meeting: replaced, so "back" does not return to it again.
        history.replaceState(null, "", "#/");
        next = { screen: "list" };
      }
      hash.current = location.hash;
      setRoute(next);
      setMeeting((current) => (next.screen === "meeting" && current?.id === next.id ? current : null));
      setError("");
      setNotice(deletedTitle === undefined ? null : `“${deletedTitle}” was deleted.`);
      document.documentElement.scrollTop = 0;
    }
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (dirty.current.size > 0) event.preventDefault();
    }
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [confirmLeave]);

  const refreshList = useCallback(async () => {
    try {
      setList(await api.list());
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    if (route.screen === "list") void refreshList();
  }, [route, refreshList]);

  const missingId = route.screen === "meeting" && meeting?.id !== route.id ? route.id : null;
  useEffect(() => {
    if (missingId === null) return;
    let current = true;
    // Anything else in the address, such as "../meetings", could reach another part of the API.
    const loading = MEETING_ID.test(missingId) ? api.get(missingId) : Promise.reject(new Error("Meeting not found."));
    loading.then(
      (loaded) => {
        if (current) setMeeting(loaded);
      },
      (cause: unknown) => {
        if (!current) return;
        // Replaced, not added, so "back" does not return to an address that fails.
        history.replaceState(null, "", "#/");
        hash.current = location.hash;
        navigated.current = true;
        setRoute({ screen: "list" });
        setError(errorMessage(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [missingId]);

  useEffect(() => {
    const name = route.screen === "new" ? "New meeting" : meeting?.title;
    document.title = name ? `${name} · Meeting Notes` : "Meeting Notes";
  }, [route, meeting]);

  function renamed(id: string, title: string) {
    // The answer may arrive after the user opened another meeting.
    setMeeting((current) => (current?.id === id ? { ...current, title } : current));
  }

  function deleted(id: string, title: string) {
    deletedTitles.current.set(id, title);
    const isDeleted = (route: Route) => route.screen === "meeting" && route.id === id;
    // Both the screen on view and the address: a change of address not yet handled may be leaving
    // a form with unsaved changes, and the hashchange handler still has to ask about it.
    if (!isDeleted(readRoute(hash.current)) || !isDeleted(readRoute())) {
      // The user already left the meeting, so what they have open stays as it is.
      // If they are on their way back to it, the hashchange handler opens the list instead.
      setNotice(`“${title}” was deleted.`);
      void refreshList();
      return;
    }
    // Replaced, not added, so "back" does not return to the deleted meeting.
    history.replaceState(null, "", "#/");
    hash.current = location.hash;
    navigated.current = true;
    setRoute({ screen: "list" });
    setMeeting(null);
    setCovered(false);
    setError("");
    setNotice(`“${title}” was deleted.`);
  }

  async function analyze(title: string, transcript: string) {
    let created: Meeting;
    try {
      created = await api.analyze(title, transcript);
    } catch (cause) {
      // The form shows the reason, but the user may be on another screen.
      if (readRoute().screen !== "new") {
        setNotice(
          <>
            The analysis failed. <a href="#/new">See what happened</a>
          </>,
        );
      }
      throw cause;
    }
    if (readRoute().screen === "new") {
      setMeeting(created);
      location.hash = `#/${created.id}`;
      return;
    }
    setNotice(
      <>
        Analysis finished: <a href={`#/${created.id}`}>{created.title}</a>
      </>,
    );
    void refreshList();
  }

  return (
    <>
      <div className="messages" inert={covered}>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <p role="status">{notice}</p>
      </div>
      {route.screen === "list" && <MeetingList list={list} focusTitle={navigated.current} />}
      {/* Stays mounted, so the pasted text survives a visit to another screen. */}
      <div hidden={route.screen !== "new"}>
        <NewMeeting active={route.screen === "new"} onAnalyze={analyze} />
      </div>
      {meeting && route.screen === "meeting" && (
        <MeetingView
          key={meeting.id}
          initial={meeting}
          focusTitle={navigated.current}
          dirty={dirty}
          confirmLeave={confirmLeave}
          onCover={setCovered}
          onRenamed={renamed}
          onDeleted={deleted}
        />
      )}
    </>
  );
}
