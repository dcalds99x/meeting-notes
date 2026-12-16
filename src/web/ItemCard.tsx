import { useEffect, useRef, useState, type RefObject } from "react";
import { findRange, toSearchable } from "../shared/evidence";
import type { Evidence, Item, ItemPatch, ItemStatus } from "../shared/types";
import { errorMessage } from "./api";
import { EvidenceSource } from "./EvidenceSource";
import type { Unsaved } from "./unsaved";
import { ItemForm } from "./ItemForm";
import { STATUS_LABELS } from "./ItemRow";
import { useRestoreFocus } from "./useRestoreFocus";

type Props = {
  item: Item;
  /** Receives focus when the item opens and when a pressed button leaves the screen. */
  heading: RefObject<HTMLHeadingElement | null>;
  dirty: Unsaved;
  /** Tells whether the edit form is open. */
  onEditing: (editing: boolean) => void;
  onEdit: (changes: ItemPatch) => Promise<void>;
  onStatus: (status: ItemStatus) => Promise<void>;
  onShowInTranscript: () => void;
};

/** The open item: everything needed to decide, and the decision. */
export function ItemCard({ item, heading, dirty, onEditing, onEdit, onStatus, onShowInTranscript }: Props) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const restoreFocus = useRef(false);
  const rememberFocus = useRestoreFocus(busy);

  useEffect(() => {
    onEditing(editing);
    return () => onEditing(false);
  }, [editing, onEditing]);

  // The pressed button leaves the screen, so keyboard users continue from the item's title.
  useEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    heading.current?.focus();
  }, [editing, item.status, heading]);

  function startEditing() {
    setError(""); // about an earlier attempt
    setEditing(true);
  }

  function closeForm() {
    restoreFocus.current = true;
    setEditing(false);
  }

  async function setStatus(status: ItemStatus) {
    rememberFocus();
    setBusy(true);
    setError("");
    restoreFocus.current = status === "pending"; // otherwise the next item opens and takes the focus
    try {
      await onStatus(status);
    } catch (cause) {
      restoreFocus.current = false;
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  // Also shown while editing, so the user can check the item against its source.
  const excerpt =
    item.origin === "manual" ? (
      <p className="muted excerpt">Added manually</p>
    ) : (
      <figure className="excerpt">
        {!item.confirmed && (
          <figcaption className="warn">Unconfirmed. This excerpt is not in the transcript as written here:</figcaption>
        )}
        <blockquote>{item.quote?.trim() || "(empty)"}</blockquote>
        {item.confirmed && (
          <button type="button" className="text-button" onClick={onShowInTranscript}>
            Show in transcript
          </button>
        )}
      </figure>
    );

  if (editing) {
    return (
      <div className="open" role="group" aria-label={`Edit: ${item.title}`}>
        <ItemForm
          item={item}
          submitLabel="Save"
          dirty={dirty}
          onCancel={closeForm}
          onSubmit={async (_type, _fields, changes) => {
            // Unchanged fields stay out, so they cannot undo a change saved elsewhere.
            if (Object.keys(changes).length > 0) await onEdit(changes);
            closeForm();
          }}
        />
        {excerpt}
      </div>
    );
  }

  return (
    <div className="open" role="group" aria-label={item.title}>
      <h3 ref={heading} tabIndex={-1}>
        {item.title}
      </h3>
      {item.status !== "pending" && <p className="muted">{STATUS_LABELS[item.status]}</p>}
      {item.description && <p className="description">{item.description}</p>}
      {item.type === "task" && (
        <dl>
          <EvidenceField label="Owner" evidence={item.owner} excerpt={item.quote} />
          <EvidenceField label="Deadline" evidence={item.deadline} excerpt={item.quote} />
        </dl>
      )}
      {excerpt}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <div className="actions">
        {item.status === "pending" ? (
          <>
            <button type="button" className="button primary" disabled={busy} onClick={() => void setStatus("approved")}>
              Approve
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => void setStatus("discarded")}>
              Discard
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={busy} onClick={() => void setStatus("pending")}>
            {item.status === "approved" ? "Undo approval" : "Restore"}
          </button>
        )}
        <button type="button" className="quiet" disabled={busy} onClick={startEditing}>
          Edit
        </button>
      </div>
    </div>
  );
}

type EvidenceFieldProps = { label: string; evidence: Evidence | null; excerpt: string | null };

function EvidenceField({ label, evidence, excerpt }: EvidenceFieldProps) {
  // The item's own excerpt is right below, so the same words are not shown twice. "5 January" is not in "15 January".
  const repeated = evidence?.quote && excerpt && findRange(toSearchable(excerpt), evidence.quote);
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {evidence ? <span className="value">{evidence.value}</span> : <span className="muted">not provided</span>}
        {!repeated && <EvidenceSource evidence={evidence} />}
      </dd>
    </div>
  );
}
