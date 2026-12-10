import { getLocale, getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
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
    <div className="flex max-w-md flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <h2 id="members-title" className="font-semibold">
          {t("members.title")}
        </h2>
        <ul aria-labelledby="members-title" className="flex flex-col gap-2">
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
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-semibold">{t("inviteTitle")}</h2>
        <InviteForm shopId={membership.shop.id} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 id="pending-title" className="font-semibold">
          {t("pendingTitle")}
        </h2>
        {invites?.length ? (
          <ul aria-labelledby="pending-title" className="flex flex-col gap-2">
            {invites.map((invite) => (
              <li
                key={invite.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="flex min-w-0 flex-col">
                  <span dir="ltr" className="truncate text-start">
                    {invite.email}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t(`roles.${invite.role}`)}
                    {hasExpired(invite.expires_at) && (
                      <>
                        {" · "}
                        <span className="font-semibold text-destructive">
                          {t("expired")}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                <div className="flex shrink-0 items-start gap-2">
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
      </section>
    </div>
  );
}

// Expired invites stay in the list, marked, with "Send again" (T-ACC-16).
function hasExpired(expiresAt: string) {
  return new Date(expiresAt).getTime() < Date.now();
}
