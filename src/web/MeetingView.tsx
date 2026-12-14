import { useEffect, useRef, useState } from "react";
import { approvedTickets } from "../shared/ticket";
import { ITEM_TYPES, type Item, type ItemPatch, type ItemType, type Meeting } from "../shared/types";
import { api } from "./api";
import { ItemCard } from "./ItemCard";
import { ItemForm, type ItemFields } from "./ItemForm";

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

type Props = {
  initial: Meeting;
  /** Moves focus to the title, for when the control the user was on left the screen. */
  focusTitle: boolean;
};

export function MeetingView({ initial, focusTitle }: Props) {
  const [items, setItems] = useState(initial.items);
  const [adding, setAdding] = useState(false);
  const [copyResult, setCopyResult] = useState<"none" | "copied" | "denied">("none");
  const addButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const formWasOpen = useRef(false);

  useEffect(() => {
    if (focusTitle) heading.current?.focus();
  }, [focusTitle]);

  // Runs after the render that enables the button again: a disabled button cannot take focus.
  useEffect(() => {
    if (formWasOpen.current && !adding) addButton.current?.focus();
    formWasOpen.current = adding;
  }, [adding]);

  const approved = items.filter((item) => item.status === "approved").length;
  const markdown = approvedTickets(items);

  // Takes only the changed item from each answer: answers may arrive out of order.
  async function patch(itemId: string, changes: ItemPatch) {
    const saved = (await api.patchItem(initial.id, itemId, changes)).items.find(({ id }) => id === itemId)!;
    setItems((current) => current.map((item) => (item.id === itemId ? saved : item)));
    setCopyResult("none");
  }

  async function add(type: ItemType, { title, description, owner, deadline }: ItemFields) {
    const fields = type === "task" ? { title, description, owner, deadline } : { title, description };
    const saved = await api.addItem(initial.id, { type, ...fields });
    setItems((current) => [...current, ...saved.items.filter((item) => !current.some(({ id }) => id === item.id))]);
    setAdding(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyResult("copied");
    } catch {
      setCopyResult("denied");
    }
  }

  return (
    <article>
      <header className="meeting-header">
        <h2 ref={heading} tabIndex={-1}>
          {initial.title}
        </h2>
        <div className="actions">
          <button ref={addButton} type="button" onClick={() => setAdding(true)} disabled={adding}>
            Add item
          </button>
          <button type="button" className="primary" disabled={approved === 0} onClick={() => void copy()}>
            Copy approved ({approved})
          </button>
        </div>
      </header>
      <p role="status" className="muted">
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
      {adding && (
        <section className="card" aria-label="New item">
          <ItemForm submitLabel="Add" onSubmit={add} onCancel={() => setAdding(false)} />
        </section>
      )}
      {ITEM_TYPES.map((type) => {
        const group: Item[] = items.filter((item) => item.type === type);
        return (
          <section key={type} aria-labelledby={`group-${type}`}>
            <h3 id={`group-${type}`}>{GROUP_TITLES[type]}</h3>
            {group.length === 0 && <p className="muted">{EMPTY_GROUP[type]}</p>}
            {group.map((item) => (
              <ItemCard key={item.id} item={item} onPatch={(changes) => patch(item.id, changes)} />
            ))}
          </section>
        );
      })}
    </article>
  );
}
