"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const WAIT_MS = 250;

// Search while typing (T-CON-3). 250 ms after the last key, the text goes
// into the address (?q=) and the page shows the matches. It's also a plain
// GET form, so Enter works before the page is ready.
export function ContactSearchBox({
  query,
  type,
  label,
  searching,
}: {
  query: string; // the search on screen now
  type: "customer" | "supplier" | null; // the open tab
  label: string;
  searching: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The search changed without typing (Clear, Back): show it in the box.
  // Never while someone is typing in it.
  useEffect(() => {
    const box = input.current;
    if (box && document.activeElement !== box) box.value = query;
  }, [query]);
  // Going to a tab or a contact: forget a search still waiting, or it would
  // bring me back to the old tab.
  useEffect(() => () => clearTimeout(timer.current), [type]);

  function search() {
    clearTimeout(timer.current);
    const params = new URLSearchParams();
    if (type) params.set("type", type);
    const text = input.current?.value.trim();
    if (text) params.set("q", text);
    // replace: Back leaves the list instead of undoing letter by letter.
    startTransition(() =>
      router.replace(
        params.size ? `/app/contacts?${params}` : "/app/contacts",
        { scroll: false },
      ),
    );
  }

  return (
    <form
      method="get"
      role="search"
      className="flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        search();
      }}
    >
      {type && <input type="hidden" name="type" value={type} />}
      <Label htmlFor="q">{label}</Label>
      <Input
        ref={input}
        id="q"
        name="q"
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={100}
        defaultValue={query}
        onChange={() => {
          clearTimeout(timer.current);
          timer.current = setTimeout(search, WAIT_MS);
        }}
        className="md:h-11"
      />
      {/* Always there, so the list doesn't jump. */}
      <p aria-hidden="true" className="h-4 text-xs text-muted-foreground">
        {pending && searching}
      </p>
    </form>
  );
}
