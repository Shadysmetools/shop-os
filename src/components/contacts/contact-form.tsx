"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { SaveBar } from "@/components/app/save-bar";
import { useSafeActionState } from "@/components/app/use-safe-action-state";
import { FormField } from "@/components/auth/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  saveContactAction,
  type ContactFormState,
} from "@/lib/contact-actions";
import { contactFields, readContactForm } from "@/lib/contacts/contact-form";
import {
  contactTypes,
  type Contact,
  type ContactType,
} from "@/lib/contacts/contact-repository";
import { displayPhone } from "@/lib/contacts/normalize-phone";
import { toMoneyInput } from "@/lib/pricing";

// Add or edit a contact (T-CON-2). Adding shows 3 fields, so it's quick
// while the customer waits; the rest is under "More details" (a native
// <details>, like the product form). Checked here first, then by the Server
// Action (same rules), then by the database.
export function ContactForm({
  contact,
  initialType = "customer",
  canSetLimit,
  decimals,
  shopId,
}: {
  contact?: Contact; // missing = a new contact
  initialType?: ContactType;
  canSetLimit: boolean; // owner or manager
  decimals: number; // of the shop's currency: 2 for EGP
  shopId: string;
}) {
  const t = useTranslations("Contacts");
  const { state, send, early, pending } = useSafeActionState<ContactFormState>(
    saveContactAction,
    ({ values }) => ({
      formError: contact ? "noAnswer" : "noAnswerNew",
      values,
    }),
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  // While saving, hide the last answer's errors: they may already be fixed.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  // What the contact has now, as the boxes show it. Each goes along hidden as
  // "before.<field>", so only what I changed is saved.
  const current: Record<string, string> = {
    name: contact?.name ?? "",
    phone: contact ? displayPhone(contact.phone) : "",
    type: contact?.type ?? initialType,
    email: contact?.email ?? "",
    address: contact?.address ?? "",
    taxId: contact?.taxId ?? "",
    creditLimit:
      contact && contact.creditLimit !== null
        ? toMoneyInput(contact.creditLimit, decimals)
        : "",
  };
  // After an error, what was typed comes first (a tap before the page is
  // ready reloads it, T-ACC-17).
  const initial = (field: string) => state.values?.[field] ?? current[field];
  const inDetails = ["email", "address", "taxId", "creditLimit"];

  // Move to the first wrong field; open "More details" if it's in there.
  const form = useRef<HTMLFormElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const wrong = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    if (wrong && details.current?.contains(wrong)) details.current.open = true;
    wrong?.focus();
  }, [clientErrors, state]);

  // We submit by hand: React empties a <form action> even when the server
  // answers with an error, and what was typed must stay. (action= is for a
  // tap before the page is ready, T-ACC-17.)
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = readContactForm(data, decimals);
    if (!read.ok) {
      setClientErrors(read.errors);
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
      noValidate
      className="flex flex-col gap-4"
    >
      {/* The shop this page was opened for (T-ACC-15): if I switch shop in
          another tab, saving here is refused. */}
      <input type="hidden" name="shopId" value={shopId} />
      {contact && <input type="hidden" name="id" value={contact.id} />}
      {contact &&
        contactFields.map((field) => (
          <input
            key={field}
            type="hidden"
            name={`before.${field}`}
            value={state.values?.[`before.${field}`] ?? current[field]}
          />
        ))}

      <FormField
        name="name"
        label={t("form.name")}
        autoComplete="off"
        maxLength={200}
        defaultValue={initial("name")}
        error={err("name")}
      />
      <FormField
        name="phone"
        type="tel"
        label={t("form.phone")}
        dir="ltr"
        autoComplete="off"
        maxLength={40}
        defaultValue={initial("phone")}
        error={err("phone")}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="type">{t("form.type")}</Label>
        <select
          id="type"
          name="type"
          defaultValue={initial("type")}
          aria-invalid={errors.type ? true : undefined}
          aria-describedby={errors.type ? "type-error" : undefined}
          className="h-11 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        >
          {contactTypes.map((type) => (
            <option key={type} value={type}>
              {t(`types.${type}`)}
            </option>
          ))}
        </select>
        {errors.type && (
          <p id="type-error" className="text-sm text-destructive">
            {err("type")}
          </p>
        )}
      </div>

      <details
        ref={details}
        open={
          Boolean(contact) || inDetails.some((field) => state.values?.[field])
        }
        className="group rounded-lg border"
      >
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 font-medium">
          {t("form.moreDetails")}
          {/* The arrow: flex hides the browser's own marker. */}
          <span
            aria-hidden="true"
            className="text-muted-foreground transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t p-4 sm:p-6">
          <FormField
            name="email"
            type="email"
            label={t("form.email")}
            dir="ltr"
            autoComplete="off"
            maxLength={254}
            defaultValue={initial("email")}
            error={err("email")}
          />
          <FormField
            name="address"
            label={t("form.address")}
            autoComplete="off"
            maxLength={200}
            defaultValue={initial("address")}
            error={err("address")}
          />
          <FormField
            name="taxId"
            label={t("form.taxId")}
            dir="ltr"
            autoComplete="off"
            maxLength={50}
            defaultValue={initial("taxId")}
            error={err("taxId")}
          />
          {canSetLimit && (
            <FormField
              name="creditLimit"
              label={t("form.creditLimit")}
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={initial("creditLimit")}
              error={err("creditLimit")}
              hint={t("form.creditLimitHint")}
            />
          )}
        </div>
      </details>

      {state.formError && !clientErrors && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      <SaveBar>
        <Button
          type="submit"
          disabled={pending}
          className="h-12 flex-1 md:h-10 md:flex-none"
        >
          {t("form.save")}
        </Button>
        <Link
          href={
            contact
              ? `/app/contacts/${contact.id}`
              : initialType === "supplier"
                ? "/app/contacts?type=supplier"
                : "/app/contacts"
          }
          className={buttonVariants({
            variant: "outline",
            className: "h-12 md:h-10",
          })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
