import { getLocale, getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { setLocale } from "@/i18n/actions";
import { locales } from "@/i18n/config";

// AR / EN toggle. A plain form posting to a Server Action: it works even
// before JavaScript loads, and the page re-renders in place (same URL).
// Reused later at the top of the sign-up page (PRD 01).
export async function LanguageSwitcher() {
  const current = await getLocale();
  const t = await getTranslations("LanguageSwitcher");

  return (
    <form
      action={setLocale}
      role="group"
      aria-label={t("label")}
      className="flex gap-1"
    >
      {locales.map((locale) => (
        <Button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          variant={locale === current ? "secondary" : "ghost"}
          size="sm"
          className="md:h-11 md:px-4"
          // Each language name is written in its own language.
          lang={locale}
          aria-pressed={locale === current}
        >
          {t(locale)}
        </Button>
      ))}
    </form>
  );
}
