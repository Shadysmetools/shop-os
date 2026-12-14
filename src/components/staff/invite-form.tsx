"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { formClass } from "@/components/app/page-layout";
import { useSafeActionState } from "@/components/app/use-safe-action-state";
import { useSendOnce } from "@/components/app/use-send-once";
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
  const { state, send, early, pending } = useSafeActionState<InviteFormState>(
    createInviteAction,
    { formError: "noAnswerCheck" },
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;

  const canSend = useSendOnce(state);

  // Sent: empty the form for the next invite. (Layout effect: see
  // useSendOnce.)
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (state.sent) form.current?.reset();
  }, [state]);

  // We submit by hand: React empties a <form action> even when the server
  // answers with an error, and what was typed must stay. (action= is for a
  // tap before the page is ready.)
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = inviteSchema.safeParse(Object.fromEntries(data));
    if (!result.success) {
      setClientErrors(fieldErrors(result));
      return;
    }
    if (!canSend()) return;
    setClientErrors(null);
    startTransition(() => send(data));
  }

  return (
    <form
      ref={form}
      action={early}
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
