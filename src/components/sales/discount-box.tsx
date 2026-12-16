"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// A discount in the quick sale (T-SAL-5). Most sales have none, so first it's
// only a button; a tap opens the box.
export function DiscountBox({
  id,
  text,
  label = text,
  value,
  errorId,
  onChange,
  onDone,
}: {
  id: string;
  text: string; // what it says
  label?: string; // for a screen reader: "Discount on Tea"
  value: string;
  errorId?: string; // the error's id, if it's wrong
  onChange: (value: string) => void;
  onDone: () => void; // Enter: back to scanning
}) {
  const [open, setOpen] = useState(false);
  if (!open && value === "")
    return (
      <Button
        variant="outline"
        className="h-11 self-start"
        aria-label={label}
        onClick={() => setOpen(true)}
      >
        {text}
      </Button>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={id}>{text}</Label>
      <Input
        id={id}
        aria-label={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        autoFocus={open}
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        maxLength={20}
        className="h-11 w-20 text-center md:h-11"
        value={value}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault(); // a scanner's Enter too
          if (!errorId) onDone();
        }}
      />
      <span aria-hidden="true">%</span>
    </div>
  );
}
