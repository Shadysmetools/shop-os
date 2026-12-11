"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type SubmitEvent } from "react";

import { formClass } from "@/components/app/page-layout";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { createInviteAction, type InviteFormState } from "@/lib/invite-actions";
import { fieldErrors } from "@/lib/validation/auth";
import { inviteSchema } from "@/lib/validation/invites";

// Owner's invite form on /app/staff: email + role, checked here and again
// in the Server Action (and finally by RLS: owners only).
export function InviteForm({ shopId }: { shopId: string }) {
  const t = useTranslations("Staff");
  const [state, formAction, pending] = useActionState<
    InviteFormState,
    FormData
  >(createInviteAction, {});
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = inviteSchema.safeParse(data);
    if (!result.success) {
      event.preventDefault();
      setClientErrors(fieldErrors(result));
      return;
    }
    setClientErrors(null);
  }

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      noValidate
      className={formClass}
    >
      {/* The shop this page was opened for (T-ACC-15): if the owner
          switches shop in another tab, saving here is refused. */}
      <input type="hidden" name="shopId" value={shopId} />
      <FormField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="off"
        dir="ltr"
        error={err("email")}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role">{t("role")}</Label>
        <select
          id="role"
          name="role"
          defaultValue="cashier"
          className="h-11 md:h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        >
          <option value="cashier">{t("roles.cashier")}</option>
          <option value="manager">{t("roles.manager")}</option>
        </select>
      </div>
      {state.formError && !clientErrors && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      {state.sent && !clientErrors && (
        <p role="status" className="text-sm">
          {t("sent", { email: state.sent })}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {t("send")}
      </Button>
    </form>
  );
}
