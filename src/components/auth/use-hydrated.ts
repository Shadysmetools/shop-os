import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// false while the server HTML is on screen, true once React runs in the
// browser. Buttons that need JavaScript (Show password) stay disabled until
// then instead of silently doing nothing (T-ACC-17).
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
