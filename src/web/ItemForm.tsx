import { useEffect, useId, useState, type FormEvent, type RefObject } from "react";
import { TYPE_LABELS } from "../shared/ticket";
import { ITEM_TYPES, type Item, type ItemType } from "../shared/types";
import { errorMessage } from "./api";
import { EvidenceSource } from "./EvidenceSource";
import { useRestoreFocus } from "./useRestoreFocus";

export type ItemFields = { title: string; description: string; owner: string; deadline: string };

type Props = {
  /** When present, edits this item. Its type cannot change. */
  item?: Item;
  submitLabel: string;
  /** Kept true while the form has changes that were not saved. */
  dirty: RefObject<boolean>;
  /** `changes` has only the fields that differ from when the form opened. */
  onSubmit: (type: ItemType, fields: ItemFields, changes: Partial<ItemFields>) => Promise<void>;
  onCancel: () => void;
};

export function ItemForm({ item, submitLabel, dirty, onSubmit, onCancel }: Props) {
  const [type, setType] = useState<ItemType>(item?.type ?? "decision");
  const [initial] = useState<ItemFields>({
    title: item?.title ?? "",
    description: item?.description ?? "",
    owner: item?.owner?.value ?? "",
    deadline: item?.deadline?.value ?? "",
  });
  const [fields, setFields] = useState(initial);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rememberFocus = useRestoreFocus(busy);

  const names = Object.keys(fields) as (keyof ItemFields)[];
  const changed = names.filter((name) => fields[name].trim() !== initial[name].trim());
  const hasChanges = changed.length > 0;

  useEffect(() => {
    dirty.current = hasChanges;
    return () => {
      dirty.current = false;
    };
  }, [dirty, hasChanges]);

  const bind = (name: keyof ItemFields) => ({
    value: fields[name],
    onChange: (event: { target: { value: string } }) => setFields({ ...fields, [name]: event.target.value }),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (fields.title.trim() === "") {
      setError("The item title cannot be empty.");
      return;
    }
    rememberFocus();
    setBusy(true);
    setError("");
    try {
      const changes = Object.fromEntries(changed.map((name) => [name, fields[name]]));
      await onSubmit(type, fields, changes); // on success the parent removes this form
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        {!item && (
          <label>
            Type
            <select autoFocus value={type} onChange={(event) => setType(event.target.value as ItemType)}>
              {ITEM_TYPES.map((value) => (
                <option key={value} value={value}>
                  {TYPE_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Title
          <input autoFocus={!!item} {...bind("title")} />
        </label>
        <label>
          Description
          <textarea rows={3} {...bind("description")} />
        </label>
        {type === "task" && (
          <div className="row">
            <div className="field">
              <label>
                Owner
                <input {...bind("owner")} aria-describedby={`${id}-owner`} />
              </label>
              <div id={`${id}-owner`}>
                <EvidenceSource evidence={item?.owner ?? null} />
              </div>
            </div>
            <div className="field">
              <label>
                Deadline
                <input {...bind("deadline")} aria-describedby={`${id}-deadline`} />
              </label>
              <div id={`${id}-deadline`}>
                <EvidenceSource evidence={item?.deadline ?? null} />
              </div>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="button primary">
            {submitLabel}
          </button>
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
