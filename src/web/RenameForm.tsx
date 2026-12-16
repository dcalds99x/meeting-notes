import { useState, type FormEvent } from "react";
import { errorMessage } from "./api";
import { useUnsaved, type Unsaved } from "./unsaved";
import { useRestoreFocus } from "./useRestoreFocus";

type Props = {
  title: string;
  unsaved: Unsaved;
  onSave: (title: string) => Promise<void>;
  onCancel: () => void;
};

/** Takes the place of the meeting's title while it is renamed. */
export function RenameForm({ title, unsaved, onSave, onCancel }: Props) {
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rememberFocus = useRestoreFocus(busy);
  useUnsaved(unsaved, value.trim() !== title.trim());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (value.trim() === "") {
      setError("The meeting title cannot be empty.");
      return;
    }
    rememberFocus();
    setBusy(true);
    setError("");
    try {
      await onSave(value); // on success the parent removes this form
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  return (
    <form
      className="rename"
      onSubmit={(event) => void submit(event)}
      // From the field and both buttons. Nothing is canceled while the title is being saved.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault(); // keeps an open transcript open
        onCancel();
      }}
    >
      <fieldset disabled={busy}>
        <label>
          Meeting title
          <input
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="button primary">
            Save
          </button>
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
