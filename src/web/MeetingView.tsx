import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { approvedTickets } from "../shared/ticket";
import { ITEM_TYPES, type Item, type ItemPatch, type ItemStatus, type ItemType, type Meeting } from "../shared/types";
import { api, errorMessage } from "./api";
import { ItemCard } from "./ItemCard";
import type { Unsaved } from "./unsaved";
import { ItemForm, type ItemFields } from "./ItemForm";
import { ItemRow } from "./ItemRow";
import { RenameForm } from "./RenameForm";
import { TranscriptPanel, type TranscriptTarget } from "./TranscriptPanel";
import { useRestoreFocus } from "./useRestoreFocus";

const GROUP_TITLES: Record<ItemType, string> = {
  decision: "Decisions",
  task: "Tasks",
  question: "Open questions",
};
const EMPTY_GROUP: Record<ItemType, string> = {
  decision: "No decisions found.",
  task: "No tasks found.",
  question: "No open questions found.",
};

/** The id of the open item, "new" for the form of a new item, or null when all are folded. */
type Open = string | null;
const NEW_ITEM = "new";

const inScreenOrder = (items: Item[]) => ITEM_TYPES.flatMap((type) => items.filter((item) => item.type === type));
const isPending = (item: Item) => item.status === "pending";

/** The next pending item after `id` on screen, going back to the start of the list. */
function nextPending(items: Item[], id: string): Item | undefined {
  const ordered = inScreenOrder(items);
  const position = ordered.findIndex((item) => item.id === id);
  return [...ordered.slice(position + 1), ...ordered.slice(0, position)].find(isPending);
}

function reviewStatus(items: Item[]): string {
  if (items.length === 0) return "No items";
  const pending = items.filter(isPending).length;
  if (pending === 0) return "All reviewed";
  return pending === 1 ? "1 item to review" : `${pending} items to review`;
}

type Props = {
  initial: Meeting;
  /** Moves focus to the title, for when the control the user was on left the screen. */
  focusTitle: boolean;
  dirty: Unsaved;
  /** Asks before dropping unsaved changes. False means the user wants to stay. */
  confirmLeave: () => boolean;
  /** Tells whether the transcript covers the whole screen, so nothing behind it can take focus. */
  onCover: (covered: boolean) => void;
  /** Also called if the user opened another meeting meanwhile. */
  onRenamed: (id: string, title: string) => void;
  /** Called after the file is gone, also if the user left the meeting meanwhile. */
  onDeleted: (id: string, title: string) => void;
};

export function MeetingView({ initial, focusTitle, dirty, confirmLeave, onCover, onRenamed, onDeleted }: Props) {
  const [items, setItems] = useState(initial.items);
  const [open, setOpen] = useState<Open>(() => inScreenOrder(initial.items).find(isPending)?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** After a failed delete, focus goes back to Delete, which was disabled meanwhile. */
  const rememberDeleteFocus = useRestoreFocus(deleting);
  const [target, setTarget] = useState<TranscriptTarget | null>(null);
  const [copyResult, setCopyResult] = useState<"none" | "copied" | "denied">("none");
  const [error, setError] = useState("");
  // The same value as the state, for code that continues after a request.
  const latestItems = useRef(items);
  /** Changes each time something opens, so a late answer cannot close an item or form that was opened again. */
  const opening = useRef(0);
  const openBeforeNew = useRef<Open>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const itemHeading = useRef<HTMLHeadingElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes after the next render, when the control the user was on leaves the screen. */
  const focusNext = useRef<"item" | "end" | "add" | null>(null);
  const wide = useWideScreen();
  const covered = target !== null && !wide;

  // Before the browser handles another key, so the rest of the page is never out of step with the panel.
  useLayoutEffect(() => {
    onCover(covered);
    return () => onCover(false);
  }, [covered, onCover]);

  function showOpenItem() {
    // First the whole item, then its title, which matters more if the item is taller than the window.
    itemHeading.current?.closest("li")?.scrollIntoView?.({ block: "nearest" });
    itemHeading.current?.scrollIntoView?.({ block: "nearest" });
  }

  useEffect(() => {
    if (focusTitle) title.current?.focus();
    showOpenItem(); // in a resumed review, it can be far below the items already decided
  }, []);

  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === "add") addButton.current?.focus();
    if (next === "item") {
      itemHeading.current?.focus({ preventScroll: true });
      showOpenItem();
    }
    if (next === "end") {
      document.documentElement.scrollTop = 0;
      (copyButton.current?.disabled ? title : copyButton).current?.focus({ preventScroll: true });
    }
  }, [open]);

  const approved = items.filter((item) => item.status === "approved").length;
  const finished = approved > 0 && !items.some(isPending);
  /** At most one button is highlighted, and an open form has its own. */
  const highlightCopy = finished && !editing && !renaming && open !== NEW_ITEM;
  const markdown = approvedTickets(items);

  function closeRename() {
    setRenaming(false);
    focusTitleNext.current = true;
  }

  async function rename(title: string) {
    const saved = await api.rename(initial.id, title);
    onRenamed(saved.id, saved.title);
    closeRename();
  }

  async function remove() {
    const question = `Delete “${initial.title}”?\n\nThe file is deleted for good. What was already sent to OpenAI is not.`;
    if (!window.confirm(question)) return;
    rememberDeleteFocus();
    setDeleting(true);
    setError("");
    try {
      await api.remove(initial.id);
    } catch (cause) {
      setError(`The meeting was not deleted. ${errorMessage(cause)}`);
      setDeleting(false);
      return;
    }
    onDeleted(initial.id, initial.title);
  }

  // The form leaves the screen, so keyboard users continue from the title.
  const focusTitleNext = useRef(false);
  useEffect(() => {
    if (renaming || !focusTitleNext.current) return;
    focusTitleNext.current = false;
    title.current?.focus();
  }, [renaming]);

  function updateItems(next: Item[]) {
    latestItems.current = next;
    setItems(next);
    setCopyResult("none");
  }

  function show(next: Open, focus: typeof focusNext.current) {
    focusNext.current = focus;
    opening.current++;
    setOpen(next);
    // An open transcript follows the review.
    const item = latestItems.current.find(({ id }) => id === next);
    setTarget((current) => current && { quote: item?.confirmed ? item.quote : null, takeFocus: false });
  }

  function openItem(id: string) {
    if (confirmLeave()) show(id, "item");
  }

  function startNew() {
    if (!confirmLeave()) return;
    openBeforeNew.current = open;
    show(NEW_ITEM, null); // the form focuses its first field
  }

  // Takes only the changed item from each answer: answers may arrive out of order.
  async function patch(itemId: string, changes: ItemPatch) {
    const saved = (await api.patchItem(initial.id, itemId, changes)).items.find(({ id }) => id === itemId)!;
    updateItems(latestItems.current.map((item) => (item.id === itemId ? saved : item)));
  }

  async function setStatus(item: Item, status: ItemStatus) {
    const startedIn = opening.current;
    setError("");
    try {
      await patch(item.id, { status });
    } catch (cause) {
      if (opening.current === startedIn) throw cause; // the item shows it
      setError(`“${item.title}” was not changed. ${errorMessage(cause)}`);
      return;
    }
    // Nothing moves if the user already opened something else, or this item again.
    if (status === "pending" || opening.current !== startedIn) return;
    const next = nextPending(latestItems.current, item.id);
    show(next?.id ?? null, next ? "item" : "end");
  }

  async function add(type: ItemType, { title, description, owner, deadline }: ItemFields) {
    const startedIn = opening.current;
    const fields = type === "task" ? { title, description, owner, deadline } : { title, description };
    const saved = (await api.addItem(initial.id, { type, ...fields })).items;
    const known = new Set(latestItems.current.map(({ id }) => id));
    updateItems([...latestItems.current, ...saved.filter(({ id }) => !known.has(id))]);
    if (opening.current === startedIn) show(saved.at(-1)!.id, "item");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyResult("copied");
    } catch {
      setCopyResult("denied");
    }
  }

  const transcriptOpener = useRef<HTMLElement>(null);
  const transcriptWasOpen = useRef(false);

  function openTranscript(quote: string | null) {
    transcriptOpener.current = document.activeElement as HTMLElement | null;
    setTarget({ quote, takeFocus: true });
  }

  const closeTranscript = useCallback(() => setTarget(null), []);

  // Runs after the render that uncovers the list: nothing in it can take focus before that.
  useEffect(() => {
    if (transcriptWasOpen.current && target === null && document.activeElement === document.body) {
      const opener = transcriptOpener.current;
      (opener?.isConnected ? opener : (itemHeading.current ?? title.current))?.focus();
    }
    transcriptWasOpen.current = target !== null;
  }, [target]);

  return (
    <div className={target ? "with-transcript" : undefined}>
      <main className="page" inert={covered}>
        <div className="top">
          <a className="back" href="#/">
            Meetings
          </a>
          <div className="top-actions">
            <button type="button" className="quiet" disabled={renaming || deleting} onClick={() => setRenaming(true)}>
              Rename
            </button>
            <button type="button" className="quiet" disabled={deleting} onClick={() => void remove()}>
              Delete
            </button>
          </div>
        </div>
        <header className="head">
          <div>
            {renaming ? (
              <RenameForm title={initial.title} unsaved={dirty} onSave={rename} onCancel={closeRename} />
            ) : (
              <h1 ref={title} tabIndex={-1}>
                {initial.title}
              </h1>
            )}
            <p role="status" className="muted">
              {reviewStatus(items)}
            </p>
          </div>
          <div className="head-actions">
            <button type="button" className="quiet" onClick={() => openTranscript(null)}>
              Transcript
            </button>
            <button
              ref={copyButton}
              type="button"
              className={highlightCopy ? "button primary" : "button"}
              disabled={approved === 0}
              onClick={() => void copy()}
            >
              Copy approved{approved > 0 && ` (${approved})`}
            </button>
          </div>
        </header>
        <p role="status" className="muted copy-result">
          {copyResult === "copied" && "Tickets copied."}
          {copyResult === "denied" && "The browser did not allow the copy. Select the text below and copy it."}
        </p>
        {copyResult === "denied" && (
          <textarea
            aria-label="Tickets in Markdown"
            readOnly
            rows={10}
            value={markdown}
            onFocus={(event) => event.target.select()}
          />
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {ITEM_TYPES.map((type) => {
          const group = items.filter((item) => item.type === type);
          return (
            <section key={type} aria-labelledby={`group-${type}`}>
              <h2 id={`group-${type}`}>{GROUP_TITLES[type]}</h2>
              {group.length === 0 && <p className="muted">{EMPTY_GROUP[type]}</p>}
              <ul className="lines">
                {group.map((item) => (
                  <li key={item.id}>
                    {item.id === open ? (
                      <ItemCard
                        item={item}
                        heading={itemHeading}
                        dirty={dirty}
                        onEditing={setEditing}
                        onEdit={(changes) => patch(item.id, changes)}
                        onStatus={(status) => setStatus(item, status)}
                        onShowInTranscript={() => openTranscript(item.quote)}
                      />
                    ) : (
                      <ItemRow item={item} onOpen={() => openItem(item.id)} />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {open === NEW_ITEM ? (
          <section className="open new-item" aria-label="New item">
            <ItemForm
              submitLabel="Add"
              dirty={dirty}
              onSubmit={add}
              onCancel={() => show(openBeforeNew.current, "add")}
            />
          </section>
        ) : (
          <button ref={addButton} type="button" className="quiet add" onClick={startNew}>
            Add item
          </button>
        )}
      </main>
      {target && <TranscriptPanel transcript={initial.transcript} target={target} onClose={closeTranscript} />}
    </div>
  );
}

/** Same width as in styles.css: from here on, the transcript opens beside the list. */
const WIDE_SCREEN = "(min-width: 1000px)";

function subscribeToWidth(onChange: () => void) {
  const query = window.matchMedia?.(WIDE_SCREEN);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

const useWideScreen = () =>
  useSyncExternalStore(subscribeToWidth, () => window.matchMedia?.(WIDE_SCREEN).matches ?? true);
