"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

// Shown when a page can't load, e.g. the database doesn't answer. "Try
// again" loads the whole page fresh. The server has already logged the
// real error; nothing about it is shown here.
export default function ErrorPage() {
  const t = useTranslations("ErrorPage");

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center space-y-6 p-4 text-center">
      <div role="alert" className="space-y-2">
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("body")}</p>
      </div>
      <Button size="lg" onClick={() => window.location.reload()}>
        {t("retry")}
      </Button>
    </main>
  );
}
