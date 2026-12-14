"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import type { Found } from "@/lib/sales-actions";

const WAIT_MS = 250;

// A search box with the matches under it as buttons; tap one to pick it
// (T-SAL-1). Enter searches at once, and if the text is exactly one item's
// barcode it's picked: that is what a scanner does (it types, then Enter).
export function SearchPicker<T extends { id: string }>({
  name,
  label,
  hint,
  error,
  find,
  onPick,
  children,
  texts,
}: {
  name: string;
  label: string;
  hint?: string;
  error?: string;
  find: (text: string) => Promise<Found<T>>;
  onPick: (item: T) => void;
  children: (item: T) => ReactNode; // what a match looks like
  texts: { searching: string; none: string; failed: string };
}) {
  const ready = useHydrated();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Only the newest search may fill the list: answers can come late.
  const latest = useRef(0);
  const [found, setFound] = useState<Found<T> | "searching" | null>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  function close() {
    clearTimeout(timer.current);
    latest.current++;
    setFound(null);
  }

  function pick(item: T) {
    close();
    input.current!.value = "";
    input.current!.focus();
    onPick(item);
  }

  async function search(scanned: boolean) {
    clearTimeout(timer.current);
    const text = input.current?.value.trim() ?? "";
    if (!text) return close();
    const mine = ++latest.current;
    setFound("searching");
    const result = await find(text).catch((): Found<T> => ({
      ok: false,
      error: "searchFailed",
    }));
    const newest = mine === latest.current;
    if (scanned && result.ok && result.exact) {
      // Scans can come faster than the answers: each one counts, and the
      // box is only emptied if it still holds this one.
      if (newest) pick(result.items[0]);
      else onPick(result.items[0]);
    } else if (newest) setFound(result);
  }

  const items = found && found !== "searching" && found.ok ? found.items : [];
  return (
    <div className="flex flex-col gap-2">
      <FormField
        ref={input}
        name={name}
        label={label}
        hint={hint}
        error={error}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={100}
        readOnly={!ready} // nobody is listening yet (#167)
        onChange={() => {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(false), WAIT_MS);
        }}
        onKeyDown={(event) => {
          // Never saves the form. (isComposing: Enter picks a word in some
          // keyboards.)
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          // The next scan replaces this one instead of being added after it.
          event.currentTarget.select();
          search(true);
        }}
      />
      {items.length > 0 && (
        <ul
          aria-label={label}
          className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm"
        >
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => pick(item)}
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-start hover:bg-primary-soft focus-visible:bg-primary-soft focus-visible:outline-none"
              >
                {children(item)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {found === "searching"
          ? texts.searching
          : found && !found.ok
            ? texts.failed
            : found && items.length === 0
              ? texts.none
              : null}
      </p>
    </div>
  );
}
