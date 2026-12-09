"use client";

import { useEffect, useRef } from "react";

// T-ACC-17: the message above a form's button. role="alert" so screen
// readers say it, and it scrolls into view so a phone never hides it.
export function FormError({ message }: { message?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  if (!message) return null;
  return (
    <p ref={ref} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
