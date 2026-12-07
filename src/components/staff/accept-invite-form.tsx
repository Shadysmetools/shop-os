"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { acceptInviteAction, type AcceptState } from "@/lib/invite-actions";

export function AcceptInviteForm({ token }: { token: string }) {
  const t = useTranslations("Invite");
  const [state, formAction, pending] = useActionState<AcceptState, FormData>(
    acceptInviteAction,
    {},
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.error}`)}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {t("join")}
      </Button>
    </form>
  );
}
