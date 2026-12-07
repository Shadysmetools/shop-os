import { getTranslations } from "next-intl/server";

import { NotAllowed } from "@/components/app/not-allowed";
import { InviteForm } from "@/components/staff/invite-form";
import { Button } from "@/components/ui/button";
import { requireUser, userCan } from "@/lib/auth";
import { cancelInviteAction } from "@/lib/invite-actions";
import { createClient } from "@/lib/supabase/server";

// Staff page: invite staff by email and cancel pending invites (T-ACC-6).
// Owner only (PRD 01 Roles: "Invite and remove staff"). The members list
// comes later.
export default async function StaffPage() {
  await requireUser();
  if (!(await userCan("staff.manage"))) return <NotAllowed />;
  const t = await getTranslations("Staff");

  // Read through RLS: an owner only ever gets their own shop's invites.
  const supabase = await createClient();
  const { data: invites } = await supabase
    .from("invites")
    .select("id, email, role")
    .is("accepted_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });

  return (
    <div className="flex max-w-md flex-col gap-8">
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <h2 className="font-semibold">{t("inviteTitle")}</h2>
        <InviteForm />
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
                  </span>
                </div>
                <form action={cancelInviteAction}>
                  <input type="hidden" name="id" value={invite.id} />
                  <Button type="submit" variant="outline" size="sm">
                    {t("cancel")}
                  </Button>
                </form>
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
