import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { enabledProviders } from "@/lib/oauth";
import { continueWithProviderAction } from "@/lib/oauth-actions";

// T-ACC-9: "Continue with Google" above the email form on /login and
// /signup. Each button is a small Server Action form, so it works even
// before the page is ready (T-ACC-17). `from` says which page, so a
// cancel or an error comes back to the same page. Shows nothing (not even
// the "or with email" line) while no provider is switched on.
export async function OAuthButtons({ from }: { from: "login" | "signup" }) {
  const providers = enabledProviders();
  if (providers.length === 0) return null;
  const t = await getTranslations("Auth");

  return (
    <div className="flex flex-col gap-4">
      {providers.map((provider) => (
        <form key={provider} action={continueWithProviderAction}>
          <input type="hidden" name="provider" value={provider} />
          <input type="hidden" name="from" value={from} />
          <Button
            type="submit"
            variant="outline"
            size="lg"
            className="w-full md:h-11"
          >
            {t(`continueWith.${provider}`)}
          </Button>
        </form>
      ))}
      <p className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t("orEmail")}
        <span className="h-px flex-1 bg-border" />
      </p>
    </div>
  );
}
