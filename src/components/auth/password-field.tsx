"use client";

import { useTranslations } from "next-intl";
import { useState, type ComponentProps } from "react";

import { useHydrated } from "@/components/auth/use-hydrated";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = Omit<ComponentProps<typeof Input>, "type"> & {
  name: string;
  label: string;
  error?: string; // already translated
  hint?: string;
};

// A password box with a Show / Hide button (no eye icon: a word is clearer
// for people who are not used to apps). Same label / hint / error wiring as
// FormField. The box is always left-to-right, so the button sits at its end.
export function PasswordField({ name, label, error, hint, ...input }: Props) {
  const t = useTranslations("Auth");
  const [shown, setShown] = useState(false);
  const hydrated = useHydrated();
  const errorId = `${name}-error`;
  const hintId = `${name}-hint`;
  const describedBy = [error && errorId, hint && hintId]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <div dir="ltr" className="relative">
        <Input
          id={name}
          name={name}
          type={shown ? "text" : "password"}
          className="pe-20 md:h-11"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          {...input}
        />
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => setShown((s) => !s)}
          aria-pressed={shown}
          className="absolute inset-y-0 end-0 inline-flex min-h-11 min-w-16 items-center disabled:opacity-50 justify-center rounded-e-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {shown ? t("hidePassword") : t("showPassword")}
        </button>
      </div>
      {hint && !error && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
