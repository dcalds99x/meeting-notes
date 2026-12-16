import { useEffect, useRef, type RefObject } from "react";

/** One entry per open form with changes that were not saved. */
export type Unsaved = RefObject<Set<object>>;

/** Keeps this form in `unsaved` while it has changes, and takes it out when it closes. */
export function useUnsaved(unsaved: Unsaved, hasChanges: boolean): void {
  const key = useRef({});
  useEffect(() => {
    const forms = unsaved.current;
    if (hasChanges) forms.add(key.current);
    else forms.delete(key.current);
    return () => void forms.delete(key.current);
  }, [unsaved, hasChanges]);
}
