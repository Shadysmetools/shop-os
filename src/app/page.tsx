import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { LanguageSwitcher } from "@/components/language-switcher";
import { buttonVariants } from "@/components/ui/button";

// Placeholder home page (PRD 00b): the tagline and an AR / EN switch prove
// that translations and right-to-left work. The real landing page is T-LCH-2.
export default async function Home() {
  const t = await getTranslations("Home");

  return (
    <>
      {/* justify-end puts the switch at the end of the line: the right in
          English, the left in Arabic. */}
      <header className="flex justify-end p-4">
        <LanguageSwitcher />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
        <h1 className="text-4xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-lg text-muted-foreground">{t("tagline")}</p>
        {/* A link styled as a button: it goes to another page. */}
        <Link href="/signup" className={buttonVariants({ size: "lg" })}>
          {t("cta")}
        </Link>
      </main>
    </>
  );
}
