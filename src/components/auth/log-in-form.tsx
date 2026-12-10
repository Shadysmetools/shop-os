"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useState, type SubmitEvent } from "react";

import { PasswordField } from "@/components/auth/password-field";
import { FormField } from "@/components/auth/form-field";
import { FormError } from "@/components/auth/form-error";
import { Button } from "@/components/ui/button";
import { logInAction, type AuthFormState } from "@/lib/auth-actions";
import { fieldErrors, logInSchema } from "@/lib/validation/auth";

export function LogInForm() {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState<AuthFormState, FormData>(
    logInAction,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = logInSchema.safeParse(data);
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
      aria-busy={pending}
      className="flex flex-col gap-4"
    >
      <FormField
        name="email"
        type="email"
        label={t("email")}
        autoComplete="email"
        inputMode="email"
        dir="ltr"
        defaultValue={state.values?.email}
        error={err("email")}
      />
      <PasswordField
        name="password"
        label={t("password")}
        autoComplete="current-password"
        dir="ltr"
        error={err("password")}
      />
      <Link
        href="/forgot-password"
        className="-mt-2 inline-flex min-h-11 items-center self-end text-sm text-muted-foreground underline underline-offset-4"
      >
        {t("forgotPasswordLink")}
      </Link>
      <FormError
        message={
          state.formError && !clientErrors
            ? t(`errors.${state.formError}`)
            : undefined
        }
      />
      <Button
        type="submit"
        size="lg"
        disabled={pending}
        aria-busy={pending}
        className="md:h-11"
      >
        {pending ? t("pending") : t("logInButton")}
      </Button>
    </form>
  );
}
