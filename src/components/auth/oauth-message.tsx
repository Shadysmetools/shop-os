import { getTranslations } from "next-intl/server";

import { FormError } from "@/components/auth/form-error";

// T-ACC-9: /auth/callback sends a cancelled or failed Google sign-in back
// here with ?oauth=<key>. Only these two keys are shown: the address can't
// put any other text on the page.
export async function OAuthMessage({ oauth }: { oauth: unknown }) {
  const t = await getTranslations("Auth.errors");
  if (oauth !== "oauthCancelled" && oauth !== "oauthFailed") return null;
  return <FormError message={t(oauth)} />;
}
