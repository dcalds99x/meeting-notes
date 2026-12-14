import { useEffect, useRef, useState } from "react";
import type { Evidence, Item, ItemPatch, ItemStatus } from "../shared/types";
import { errorMessage } from "./api";
import { EvidenceSource } from "./EvidenceSource";
import { ItemForm } from "./ItemForm";

const STATUS_LABELS: Record<ItemStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  discarded: "Discarded",
};

export function ItemCard({ item, onPatch }: { item: Item; onPatch: (patch: ItemPatch) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);

  // The pressed button leaves the screen, so keyboard users continue from the item's title.
  useEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    heading.current?.focus();
  }, [editing, item.status]);

  function closeForm() {
    restoreFocus.current = true;
    setEditing(false);
  }

  async function setStatus(status: ItemStatus) {
    setBusy(true);
    setError("");
    restoreFocus.current = true;
    try {
      await onPatch({ status });
    } catch (cause) {
      restoreFocus.current = false;
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  // Read-only, and shown while editing too, so the user can check the item against its source.
  const badges = (
    <div className="badges">
      <span className={`badge status-${item.status}`}>{STATUS_LABELS[item.status]}</span>
      {item.origin === "manual" && <span className="badge">added manually</span>}
      {item.origin === "ai" && !item.confirmed && <span className="badge unconfirmed">unconfirmed</span>}
    </div>
  );
  const excerpt = item.origin === "ai" && (
    <figure>
      <figcaption>Original excerpt</figcaption>
      <blockquote>{item.quote?.trim() || "(empty)"}</blockquote>
    </figure>
  );

  if (editing) {
    return (
      <div className={`card ${item.status}`} role="group" aria-label={`Edit: ${item.title}`}>
        {badges}
        <ItemForm
          item={item}
          submitLabel="Save"
          onCancel={closeForm}
          onSubmit={async (_type, _fields, changes) => {
            // Unchanged fields stay out, so they cannot undo a change saved elsewhere.
            if (Object.keys(changes).length > 0) await onPatch(changes);
            closeForm();
          }}
        />
        {excerpt}
      </div>
    );
  }

  return (
    <div className={`card ${item.status}`} role="group" aria-label={item.title}>
      {badges}
      <h4 ref={heading} tabIndex={-1}>
        {item.title}
      </h4>
      {item.description && <p className="description">{item.description}</p>}
      {item.type === "task" && (
        <dl>
          <EvidenceField label="Owner" evidence={item.owner} />
          <EvidenceField label="Deadline" evidence={item.deadline} />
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
            <button type="button" className="approve" disabled={busy} onClick={() => void setStatus("approved")}>
              Approve
            </button>
            <button type="button" disabled={busy} onClick={() => void setStatus("discarded")}>
              Discard
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => void setStatus("pending")}>
            {item.status === "approved" ? "Undo approval" : "Restore"}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => setEditing(true)}>
          Edit
        </button>
      </div>
    </div>
  );
}

function EvidenceField({ label, evidence }: { label: string; evidence: Evidence | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {evidence ? evidence.value : <span className="muted">not provided</span>}
        <EvidenceSource evidence={evidence} />
      </dd>
    </div>
  );
}
