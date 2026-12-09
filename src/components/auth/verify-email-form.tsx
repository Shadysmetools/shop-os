"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState, type SubmitEvent } from "react";

import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import {
  resendCodeAction,
  verifyEmailAction,
  type VerifyFormState,
} from "@/lib/verify-email-actions";
import { fieldErrors } from "@/lib/validation/auth";
import {
  codeSchema,
  RESEND_WAIT_SECONDS,
  secondsUntilResend,
} from "@/lib/verify-email/verify-email";

type Props = {
  sentAt: number; // when the last code was sent (ms), from the cookie
  initialSecondsLeft: number; // worked out on the server, for the first paint
};

// T-ACC-12: type the 6-digit code from the email, or ask for a new one after
// a 60-second countdown. Two small forms, one Server Action each.
export function VerifyEmailForm({ sentAt, initialSecondsLeft }: Props) {
  const t = useTranslations("Auth");
  const [state, verifyAction, verifying] = useActionState<
    VerifyFormState,
    FormData
  >(verifyEmailAction, {});
  const [resendState, resendAction, resending] = useActionState<
    VerifyFormState,
    FormData
  >(resendCodeAction, {});
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};

  // The countdown. `now` stays null until the page runs in the browser, so
  // the first paint uses the server's number (no hydration mismatch).
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Before the first tick: the server's number, or a full wait if a code
  // was just resent.
  const secondsLeft =
    now !== null
      ? secondsUntilResend(resendState.sentAt ?? sentAt, now)
      : resendState.sentAt !== undefined
        ? RESEND_WAIT_SECONDS
        : initialSecondsLeft;

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const result = codeSchema.safeParse(data);
    if (!result.success) {
      event.preventDefault();
      setClientErrors(fieldErrors(result));
      return;
    }
    setClientErrors(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        action={verifyAction}
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-4"
      >
        <FormField
          name="code"
          label={t("codeLabel")}
          inputMode="numeric"
          autoComplete="one-time-code"
          dir="ltr"
          className="text-center text-2xl tracking-[0.5em]"
          maxLength={12}
          autoFocus
          defaultValue={state.values?.code}
          error={errors.code ? t(`errors.${errors.code}`) : undefined}
        />
        {state.formError && !clientErrors && (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${state.formError}`)}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          disabled={verifying}
          aria-busy={verifying}
          className="md:h-11"
        >
          {t("verifyButton")}
        </Button>
      </form>

      <form action={resendAction} className="flex flex-col gap-2">
        {resendState.resent && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("codeResent")}
          </p>
        )}
        {resendState.formError && (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${resendState.formError}`)}
          </p>
        )}
        <Button
          type="submit"
          variant="outline"
          className="md:h-11"
          disabled={resending || secondsLeft > 0}
        >
          {secondsLeft > 0
            ? t("resendIn", { seconds: secondsLeft })
            : t("resendButton")}
        </Button>
      </form>
    </div>
  );
}
