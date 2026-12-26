"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useTransition } from "react";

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
  type: "customer" | "supplier" | "owing" | "owed" | null; // the open tab
  label: string;
  searching: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  // A search waiting for the next key, and the last text asked for.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const asked = useRef<string | null>(query);

  function forgetWaiting() {
    clearTimeout(timer.current);
    timer.current = undefined;
  }

  function search() {
    forgetWaiting();
    const params = new URLSearchParams();
    if (type) params.set("type", type);
    const text = input.current?.value.trim() ?? "";
    asked.current = text;
    if (text) params.set("q", text);
    // replace: Back leaves the list instead of undoing letter by letter.
    startTransition(() =>
      router.replace(
        params.size ? `/app/contacts?${params}` : "/app/contacts",
        { scroll: false },
      ),
    );
  }

  // Typed before the page was ready: nobody was listening, so search now.
  const searchIfTyped = useEffectEvent(() => {
    if (input.current && input.current.value.trim() !== query) search();
  });
  useEffect(() => {
    searchIfTyped();
    return () => clearTimeout(timer.current);
  }, []);

  // The list now shows a search I didn't type (Clear, a tab, Back): put it
  // in the box. Not while my own typing is waiting or on its way.
  useEffect(() => {
    if (pending || timer.current !== undefined) return;
    if (input.current && asked.current !== query) input.current.value = query;
    asked.current = query;
  }, [query, type, pending]);

  // A tap on any link wins over a waiting search, which would otherwise
  // cancel it on a slow network.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("a"))
        return;
      forgetWaiting();
      asked.current = null; // the box must follow the page I go to
    };
    document.addEventListener("click", onClick, { capture: true });
    return () =>
      document.removeEventListener("click", onClick, { capture: true });
  }, []);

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
