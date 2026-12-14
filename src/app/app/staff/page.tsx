import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { Page } from "@/components/app/page";
import {
  Card,
  cardClass,
  Chip,
  PageHeader,
  Section,
} from "@/components/app/page-layout";
import { ResendInviteForm } from "@/components/staff/resend-invite-form";
import { InviteForm } from "@/components/staff/invite-form";
import { MemberRow } from "@/components/staff/member-row";
import { Button } from "@/components/ui/button";
import { getMyMembership, requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/format-stock";
import { cancelInviteAction } from "@/lib/invite-actions";
import { SupabaseMemberRepository } from "@/lib/members/supabase-member-repository";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

// Staff page (owner only, PRD 01 Roles: "Invite and remove staff"):
// the members list with change role and remove (T-ACC-14), then invite
// staff by email and cancel pending invites (T-ACC-6).
export default async function StaffPage() {
  await requireUser();
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "staff.manage"))
    return <NotAllowed />;
  const t = await getTranslations("Staff");
  const locale = (await getLocale()) as "ar" | "en";

  const supabase = await createClient();
  const members = await new SupabaseMemberRepository(supabase).list(
    membership.shop.id,
  );
  // Only the OPEN shop's invites: someone who owns two shops may read both
  // (T-ACC-15).
  const { data: invites } = await supabase
    .from("invites")
    .select("id, email, role, expires_at")
    .eq("shop_id", membership.shop.id)
    .is("accepted_at", null)
    .order("created_at", { ascending: false });

  return (
    <Page size="wide">
      <PageHeader title={t("title")} />

      <Section title={t("members.title")} titleId="members-title">
        <ul aria-labelledby="members-title" className="space-y-3">
          {members.map((m) => (
            <MemberRow
              key={m.id}
              member={{
                id: m.id,
                name: m.name,
                email: m.email,
                role: m.role,
                joined: formatDate(m.joinedAt.toISOString(), locale),
                isMe: m.isMe,
              }}
            />
          ))}
        </ul>
      </Section>

      <Section title={t("inviteTitle")}>
        <Card>
          <InviteForm shopId={membership.shop.id} />
        </Card>
      </Section>

      <Section title={t("pendingTitle")} titleId="pending-title">
        {invites?.length ? (
          <ul aria-labelledby="pending-title" className="space-y-3">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className={cn(
                  cardClass,
                  "flex flex-wrap items-center justify-between gap-x-4 gap-y-3",
                )}
              >
                <div className="flex min-w-0 flex-col gap-2">
                  <span dir="ltr" className="truncate text-start font-medium">
                    {invite.email}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <Chip>{t(`roles.${invite.role}`)}</Chip>
                    {hasExpired(invite.expires_at) && (
                      <span className="font-semibold text-destructive">
                        {t("expired")}
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-start gap-2">
                  {hasExpired(invite.expires_at) && (
                    <ResendInviteForm
                      id={invite.id}
                      shopId={membership.shop.id}
                    />
                  )}
                  <form action={cancelInviteAction}>
                    <input type="hidden" name="id" value={invite.id} />
                    <Button type="submit" variant="outline" size="sm">
                      {t("cancel")}
                    </Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("pendingEmpty")}</p>
        )}
      </Section>
    </Page>
  );
}

// Expired invites stay in the list, marked, with "Send again" (T-ACC-16).
function hasExpired(expiresAt: string) {
  return new Date(expiresAt).getTime() < Date.now();
}
