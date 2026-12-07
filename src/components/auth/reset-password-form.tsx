"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type SubmitEvent } from "react";

import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { updatePasswordAction, type AuthFormState } from "@/lib/auth-actions";
import { fieldErrors, resetPasswordSchema } from "@/lib/validation/auth";

// T-ACC-8, step 2: choose the new password (same 8-72 rule as sign-up).
export function ResetPasswordForm() {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState<AuthFormState, FormData>(
    updatePasswordAction,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = resetPasswordSchema.safeParse(data);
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
      className="flex flex-col gap-4"
    >
      <FormField
        name="password"
        type="password"
        label={t("newPassword")}
        autoComplete="new-password"
        dir="ltr"
        hint={t("passwordHint")}
        error={errors.password ? t(`errors.${errors.password}`) : undefined}
      />
      {state.formError && !clientErrors && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {t("saveNewPassword")}
      </Button>
    </form>
  );
}
