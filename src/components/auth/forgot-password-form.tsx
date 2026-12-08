"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type SubmitEvent } from "react";

import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import {
  requestPasswordResetAction,
  type AuthFormState,
} from "@/lib/auth-actions";
import { fieldErrors, forgotPasswordSchema } from "@/lib/validation/auth";

// T-ACC-8, step 1: ask for a reset email. `linkExpired` is set when an old
// or used reset link sent the user back here.
export function ForgotPasswordForm({ linkExpired }: { linkExpired: boolean }) {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState<AuthFormState, FormData>(
    requestPasswordResetAction,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = forgotPasswordSchema.safeParse(data);
    if (!result.success) {
      event.preventDefault();
      setClientErrors(fieldErrors(result));
      return;
    }
    setClientErrors(null);
  }

  // Same message whether or not the email has an account.
  if (state.notice === "resetSent") {
    return (
      <p role="status" className="text-center">
        {t("resetSent")}
      </p>
    );
  }

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      {linkExpired && (
        <p role="alert" className="text-sm text-destructive">
          {t("errors.linkExpired")}
        </p>
      )}
      <FormField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        inputMode="email"
        dir="ltr"
        defaultValue={state.values?.email}
        error={errors.email ? t(`errors.${errors.email}`) : undefined}
      />
      <Button type="submit" size="lg" disabled={pending}>
        {t("sendResetButton")}
      </Button>
    </form>
  );
}
