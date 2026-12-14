import { useLayoutEffect, useRef } from "react";

// One tap on Save = one save (#171). `pending` isn't enough: React updates it
// a moment after the tap, and a second tap in that moment is sent too.
//
//   const canSend = useSendOnce(state);       // state: from useActionState
//   if (!canSend()) return;                   // right before sending
//
// The first call says yes, the next ones no, until the answer (a new state)
// is on the screen. A form that is emptied after a save must do it in a
// useLayoutEffect as well: a useEffect runs later, and a tap in between
// would send the old text again.
export function useSendOnce(state: unknown): () => boolean {
  const sending = useRef(false);
  useLayoutEffect(() => {
    sending.current = false;
  }, [state]);
  return () => {
    if (sending.current) return false;
    sending.current = true;
    return true;
  };
}
