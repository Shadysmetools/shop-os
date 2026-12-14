"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { useSafeActionState } from "@/components/app/use-safe-action-state";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { currencies } from "@/lib/format-money";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/settings-actions";
import { fieldErrors } from "@/lib/validation/auth";
import { logoRules, settingsSchema } from "@/lib/validation/settings";

type Shop = {
  name: string;
  currency: string;
  language: string;
  phone: string | null;
  address: string | null;
};

const selectClass =
  "h-11 md:h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm";

// Shop settings form (PRD 01 screen): name, logo, currency, language,
// phone, address. Checked here, again in the Server Action, and finally by
// RLS and Storage RLS (owner only, own shop folder only).
export function SettingsForm({ shop, shopId }: { shop: Shop; shopId: string }) {
  const t = useTranslations("Settings");
  const locale = useLocale();
  // "جنيه مصري" / "Egyptian Pound": the browser knows the names, we add the code.
  const currencyNames = new Intl.DisplayNames(locale, { type: "currency" });
  const logoInput = useRef<HTMLInputElement>(null);
  const [logoName, setLogoName] = useState("");
  const { state, send, early, pending } = useSafeActionState<SettingsFormState>(
    saveSettingsAction,
    { formError: "noAnswer" },
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  // After a save only: show the saved values and forget the picked logo
  // file (onReset below).
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.saved) form.current?.reset();
  }, [state]);

  // We submit by hand: React empties a <form action> even when the server
  // answers with an error, and what was typed must stay. (action= is for a
  // tap before the page is ready.)
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = settingsSchema.safeParse(
      Object.fromEntries(
        ["name", "currency", "language", "phone", "address"].map((k) => [
          k,
          String(data.get(k) ?? ""),
        ]),
      ),
    );
    const found = fieldErrors(result);
    const logo = data.get("logo");
    if (logo instanceof File && logo.size > 0) {
      const problem = logoRules.check(logo);
      if (problem) found.logo = problem;
    }
    if (Object.keys(found).length) {
      setClientErrors(found);
      return;
    }
    setClientErrors(null);
    startTransition(() => send(data));
  }

  return (
    <form
      ref={form}
      action={early}
      onSubmit={onSubmit}
      onReset={() => setLogoName("")}
      noValidate
      className="flex flex-col gap-4"
    >
      {/* The shop this page was opened for (T-ACC-15): if the owner
          switches shop in another tab, saving here is refused. */}
      <input type="hidden" name="shopId" value={shopId} />
      <FormField
        name="name"
        label={t("name")}
        defaultValue={shop.name}
        error={err("name")}
      />

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="logo">{t("logo")}</Label>
        {/* The real file input is hidden: the browser's own "Choose File /
            No file chosen" is English whatever the page language is. */}
        <input
          ref={logoInput}
          id="logo"
          name="logo"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e) => setLogoName(e.target.files?.[0]?.name ?? "")}
          aria-invalid={errors.logo ? true : undefined}
          aria-describedby={errors.logo ? "logo-error" : "logo-hint"}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => logoInput.current?.click()}
          >
            {logoName ? t("logoChange") : t("logoChoose")}
          </Button>
          <span
            dir="auto"
            className="min-w-0 truncate text-sm text-muted-foreground"
          >
            {logoName || t("logoNone")}
          </span>
        </div>
        {errors.logo ? (
          <p id="logo-error" className="text-sm text-destructive">
            {err("logo")}
          </p>
        ) : (
          <p id="logo-hint" className="text-xs text-muted-foreground">
            {t("logoHint")}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="currency">{t("currency")}</Label>
        {/* key: after a save the page sends the new value, but a <select>
            only reads defaultValue once. A new key rebuilds it, so it shows
            the saved value (otherwise the next save wrote the old one back). */}
        <select
          key={shop.currency}
          id="currency"
          name="currency"
          defaultValue={shop.currency}
          className={selectClass}
        >
          {currencies.map((code) => (
            <option key={code} value={code}>
              {currencyNames.of(code)} ({code})
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="language">{t("language")}</Label>
        <select
          key={shop.language}
          id="language"
          name="language"
          defaultValue={shop.language}
          aria-describedby="language-hint"
          className={selectClass}
        >
          <option value="ar">العربية</option>
          <option value="en">English</option>
        </select>
        <p id="language-hint" className="text-xs text-muted-foreground">
          {t("languageHint")}
        </p>
      </div>

      <FormField
        name="phone"
        type="tel"
        label={t("phone")}
        dir="ltr"
        defaultValue={shop.phone ?? ""}
        error={err("phone")}
      />
      <FormField
        name="address"
        label={t("address")}
        defaultValue={shop.address ?? ""}
        error={err("address")}
      />

      {state.formError && !clientErrors && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      {state.saved && !clientErrors && (
        <p role="status" className="text-sm">
          {t("saved")}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {t("save")}
      </Button>
    </form>
  );
}
