import { useEffect } from "react";

/**
 * After some answers the buttons are gone, and the focus with them: move it to
 * the page's title, which says what it is now.
 */
export function useTitleFocus() {
  useEffect(
    () => () => {
      if (document.activeElement !== document.body) return;
      const title = document.querySelector<HTMLElement>("main h1");
      title?.setAttribute("tabindex", "-1");
      title?.focus({ preventScroll: true });
    },
    [],
  );
}
