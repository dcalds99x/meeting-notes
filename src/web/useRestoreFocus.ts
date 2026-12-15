import { useEffect, useRef } from "react";

/**
 * Disabling a control during a request drops its focus. Call the returned function before the request,
 * and focus goes back to the control when `busy` ends, unless it left the screen or the user moved on.
 */
export function useRestoreFocus(busy: boolean): () => void {
  const focused = useRef<Element>(null);

  useEffect(() => {
    if (busy) return;
    const element = focused.current;
    focused.current = null;
    if (document.activeElement === document.body && element instanceof HTMLElement) element.focus();
  }, [busy]);

  return () => {
    focused.current = document.activeElement;
  };
}
