"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { resendInviteAction, type ResendState } from "@/lib/invite-actions";

// T-ACC-16: "Send again" on an expired invite: a new link, 7 more days.
export function ResendInviteForm({
  id,
  shopId,
}: {
  id: string;
  shopId: string;
}) {
  const t = useTranslations("Staff");
  const [state, formAction, pending] = useActionState<ResendState, FormData>(
    resendInviteAction,
    {},
  );

  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="shopId" value={shopId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {t("resend")}
      </Button>
      {state.formError && (
        <p role="alert" className="text-end text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </form>
  );
}
