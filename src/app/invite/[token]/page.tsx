import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { LanguageSwitcher } from "@/components/language-switcher";
import { AcceptInviteForm } from "@/components/staff/accept-invite-form";
import { FreshLinkForm } from "@/components/staff/fresh-link-form";
import { getUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// Where the invite email's link ends up (after /auth/confirm logs the
// invitee in): "Ahmed Mobile invited you to join as cashier" + Join.
// Every real check happens in public.accept_invite, in one transaction.
export default async function InvitePage({
  params,
  searchParams,
}: PageProps<"/invite/[token]">) {
  const { token } = await params;
  // Came from /auth/confirm: the email's login link was too old (T-ACC-16).
  const linkExpired = (await searchParams).link === "expired";
  const t = await getTranslations("Invite");
  const tRoles = await getTranslations("Staff.roles");
  const user = await getUser();

  let content;
  if (!user) {
    // Not logged in: the invite can email a fresh link (T-ACC-16).
    content = (
      <>
        <p role={linkExpired ? "alert" : undefined}>
          {t(linkExpired ? "linkExpired" : "freshLinkIntro")}
        </p>
        <FreshLinkForm token={token} />
        <p className="text-sm text-muted-foreground">
          {t("logInFirst")}{" "}
          <Link href="/login" className="underline underline-offset-4">
            {t("logIn")}
          </Link>
        </p>
      </>
    );
  } else {
    const supabase = await createClient();
    const { data } = await supabase.rpc("get_invite", { p_token: token });
    const invite = (
      data as
        | { shop_name: string; role: string; email: string; status: string }[]
        | null
    )?.[0];

    if (!invite) {
      content = <p role="alert">{t("errors.notFound")}</p>;
    } else if (invite.status === "used") {
      content = <p role="alert">{t("errors.used")}</p>;
    } else if (invite.status === "expired") {
      content = <p role="alert">{t("errors.expired")}</p>;
    } else if (invite.email !== user.email?.toLowerCase()) {
      content = <p role="alert">{t("errors.wrongEmail")}</p>;
    } else {
      content = (
        <>
          <p>
            {t.rich("body", {
              shop: invite.shop_name,
              role: tRoles(invite.role),
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </p>
          <AcceptInviteForm token={token} />
        </>
      );
    }
  }

  return (
    <>
      <header className="flex justify-end px-4 py-4 sm:px-6">
        <LanguageSwitcher />
      </header>
      <main className="flex flex-1 flex-col items-center px-4 pb-12">
        <div className="flex w-full max-w-sm flex-col gap-6 text-center">
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          {content}
        </div>
      </main>
    </>
  );
}
