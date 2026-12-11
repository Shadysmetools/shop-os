"use client";

import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";

import { cardClass, Chip } from "@/components/app/page-layout";
import { Button } from "@/components/ui/button";
import {
  changeRoleAction,
  removeMemberAction,
  type MemberFormState,
} from "@/lib/member-actions";
import type { Role } from "@/lib/permissions";
import { cn } from "@/lib/utils";

// One member on the Staff page (T-ACC-14): name, email, role, joined, a role
// picker and Remove. Remove asks first, on the page itself (no browser
// popup). The owner can't give "owner" here; the last owner's own demote or
// remove is refused by the database, and we show why.
export function MemberRow({
  member,
}: {
  member: {
    id: string;
    name: string | null;
    email: string;
    role: Role;
    joined: string; // already formatted
    isMe: boolean;
  };
}) {
  const t = useTranslations("Staff");
  const [roleState, roleAction, rolePending] = useActionState<
    MemberFormState,
    FormData
  >(changeRoleAction, {});
  const [removeState, removeAction, removePending] = useActionState<
    MemberFormState,
    FormData
  >(removeMemberAction, {});
  const [picked, setPicked] = useState<string>(member.role);
  const [confirming, setConfirming] = useState(false);
  // The Remove button disappears while asking; "Keep" puts the focus back
  // on it, so keyboard and screen-reader users don't lose their place.
  const removeButton = useRef<HTMLButtonElement>(null);
  const keep = () => {
    setConfirming(false);
    requestAnimationFrame(() => removeButton.current?.focus());
  };
  const label = member.name ?? member.email;
  const error = removeState.formError ?? roleState.formError;
  const roleId = `role-${member.id}`;

  return (
    <li className={cn(cardClass, "space-y-4")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-medium">
            {label}
            {member.isMe && (
              <span className="text-muted-foreground">
                {" "}
                ({t("members.you")})
              </span>
            )}
          </span>
          {/* The email can't be faked (anyone can rename themself). */}
          <span dir="ltr" className="truncate text-start text-sm">
            {member.email}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Chip className="text-foreground">{t(`roles.${member.role}`)}</Chip>
          <span>{t("members.joined", { date: member.joined })}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-x-3 gap-y-3 border-t pt-4">
        <form action={roleAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="memberId" value={member.id} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={roleId} className="text-sm font-medium">
              {t("members.worksAs")}
            </label>
            <select
              id={roleId}
              name="role"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
              className="h-11 rounded-lg border border-input bg-transparent px-2.5 text-sm md:h-8"
            >
              {member.role === "owner" && (
                <option value="owner" disabled>
                  {t("roles.owner")}
                </option>
              )}
              <option value="manager">{t("roles.manager")}</option>
              <option value="cashier">{t("roles.cashier")}</option>
            </select>
          </div>
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={rolePending || picked === member.role}
          >
            {t("members.saveRole")}
          </Button>
        </form>

        {!confirming ? (
          <Button
            ref={removeButton}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirming(true)}
          >
            {t("members.remove")}
          </Button>
        ) : (
          <form
            action={removeAction}
            role="group"
            aria-label={t("members.confirm", { name: label })}
            className="flex flex-wrap items-center gap-2"
          >
            <input type="hidden" name="memberId" value={member.id} />
            <span className="text-sm">
              {t("members.confirm", { name: label })}
            </span>
            <Button
              type="submit"
              variant="destructive"
              size="sm"
              disabled={removePending}
            >
              {t("members.confirmYes")}
            </Button>
            {/* The focus starts on the safe choice. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              autoFocus
              onClick={keep}
            >
              {t("members.keep")}
            </Button>
          </form>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`members.errors.${error}`)}
        </p>
      )}
      {roleState.saved && !error && (
        <p role="status" className="text-sm">
          {t("members.saved")}
        </p>
      )}
    </li>
  );
}
