"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { FormError } from "@/components/auth/form-error";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import type { AuthFormState } from "@/lib/auth-actions";
import { createMyShopAction } from "@/lib/oauth-actions";

// T-ACC-9: /welcome, "Name your shop". A Server Action form (works before
// the page is ready, T-ACC-17); the server checks the name (1-100).
export function WelcomeForm() {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState<AuthFormState, FormData>(
    createMyShopAction,
    {},
  );
  const error = state.errors?.shopName;

  return (
    <form
      action={formAction}
      noValidate
      aria-busy={pending}
      className="flex flex-col gap-4"
    >
      <FormField
        name="shopName"
        label={t("shopName")}
        autoComplete="organization"
        defaultValue={state.values?.shopName}
        error={error ? t(`errors.${error}`) : undefined}
      />
      <FormError
        message={state.formError ? t(`errors.${state.formError}`) : undefined}
      />
      <Button
        type="submit"
        size="lg"
        disabled={pending}
        aria-busy={pending}
        className="md:h-11"
      >
        {pending ? t("pending") : t("signUpButton")}
      </Button>
    </form>
  );
}
