import type { ReactNode } from "react";

// T-UX-4: a form's Save (and Cancel) on a phone: stuck to the bottom of
// the screen, just above the tab bar (or right above the keyboard while
// typing, see --tabbar-h in globals.css), so it's reachable without
// scrolling a long form. From md up it's a normal row under the form.
export function SaveBar({ children }: { children: ReactNode }) {
  return (
    <div
      data-savebar
      className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-30 -mx-4 flex gap-2 border-t bg-background px-4 py-3 sm:-mx-6 sm:px-6 md:static md:mx-0 md:border-0 md:bg-transparent md:p-0"
    >
      {children}
    </div>
  );
}
