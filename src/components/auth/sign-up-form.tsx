"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type SubmitEvent } from "react";

import { PasswordField } from "@/components/auth/password-field";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { signUpAction, type AuthFormState } from "@/lib/auth-actions";
import { fieldErrors, signUpSchema } from "@/lib/validation/auth";

export function SignUpForm() {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState<AuthFormState, FormData>(
    signUpAction,
    {},
  );
  // Browser check first, for instant feedback. The server checks again.
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = signUpSchema.safeParse(data);
    if (!result.success) {
      event.preventDefault(); // don't send a form we already know is wrong
      setClientErrors(fieldErrors(result));
      return;
    }
    setClientErrors(null);
  }

  return (
    // noValidate: our own translated messages instead of the browser's.
    <form
      action={formAction}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      <FormField
        name="fullName"
        label={t("fullName")}
        autoComplete="name"
        defaultValue={state.values?.fullName}
        error={err("fullName")}
      />
      <FormField
        name="shopName"
        label={t("shopName")}
        autoComplete="organization"
        defaultValue={state.values?.shopName}
        error={err("shopName")}
      />
      <FormField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        inputMode="email"
        dir="ltr"
        hint={t("emailCodeHint")}
        defaultValue={state.values?.email}
        error={err("email")}
      />
      <PasswordField
        name="password"
        label={t("password")}
        autoComplete="new-password"
        dir="ltr"
        hint={t("passwordHint")}
        error={err("password")}
      />
      {state.formError && !clientErrors && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {t("signUpButton")}
      </Button>
    </form>
  );
}
