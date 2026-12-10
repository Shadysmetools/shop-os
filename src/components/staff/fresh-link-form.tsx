"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { sendFreshLinkAction, type FreshLinkState } from "@/lib/invite-actions";

// T-ACC-16: on the invite page when you aren't logged in (often: the email's
// login link was older than 10 minutes). Emails a fresh link to the invited
// address while the invite is still valid. The address isn't shown here.
export function FreshLinkForm({ token }: { token: string }) {
  const t = useTranslations("Invite");
  const [state, formAction, pending] = useActionState<FreshLinkState, FormData>(
    sendFreshLinkAction,
    {},
  );

  if (state.sent) {
    return (
      <p role="status" className="text-sm">
        {t("freshLinkSent")}
      </p>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`freshLinkErrors.${state.error}`)}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {t("sendFreshLink")}
      </Button>
    </form>
  );
}
