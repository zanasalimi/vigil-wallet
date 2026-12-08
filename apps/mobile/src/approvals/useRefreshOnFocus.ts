import { useEffect, useRef } from 'react';

/**
 * Runs `refresh` when a tab regains focus, so approvals granted elsewhere show up without a
 * manual retry. The first render is skipped because the screen starts its own scan.
 */
export function useRefreshOnFocus(refresh: () => void, focused: boolean): void {
  const wasFocused = useRef(focused);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (focused && !wasFocused.current) refresh();
    wasFocused.current = focused;
  }, [focused, refresh]);
}
