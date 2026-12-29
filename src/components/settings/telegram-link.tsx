"use client";

import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { Button } from "@/components/ui/button";
import {
  linkTelegramAction,
  unlinkTelegramAction,
  type TelegramFormState,
} from "@/lib/telegram-actions";

// T-AI-2: link or unlink this shop's Telegram. A new code replaces the old
// one, so asking twice is harmless; a dropped connection keeps the page.
const getCode = orNoAnswer(linkTelegramAction, { formError: "generic" });
const unlink = orNoAnswer(unlinkTelegramAction, { formError: "generic" });

type Props = {
  shopId: string;
  linked: { username: string | null; since: string } | null;
  botUsername: string | null;
};

// A new key when the shop changes or the link comes or goes: the code, the confirm step and old
// errors are forgotten (review #207: an unlinked page showed the used code).
export function TelegramLink(props: Props) {
  return (
    <TelegramLinkInner
      key={`${props.shopId}-${props.linked ? "linked" : "not-linked"}`}
      {...props}
    />
  );
}

function TelegramLinkInner({ shopId, linked, botUsername }: Props) {
  const t = useTranslations("TelegramSettings");
  const [codeState, codeAction, codePending] = useActionState<
    TelegramFormState,
    FormData
  >(getCode, {});
  const [unlinkState, unlinkAction, unlinkPending] = useActionState<
    TelegramFormState,
    FormData
  >(unlink, {});
  const [confirming, setConfirming] = useState(false);
  const unlinkButton = useRef<HTMLButtonElement>(null);
  const error = codeState.formError ?? unlinkState.formError;

  if (linked)
    return (
      <div className="space-y-4">
        <p className="font-medium">
          {linked.username
            ? t("linkedAs", { name: linked.username })
            : t("linked")}
        </p>
        <p className="text-sm text-muted-foreground">
          {t("since", { date: linked.since })}
        </p>
        {!confirming ? (
          <Button
            ref={unlinkButton}
            type="button"
            variant="outline"
            onClick={() => setConfirming(true)}
          >
            {t("unlink")}
          </Button>
        ) : (
          <form
            action={unlinkAction}
            role="group"
            aria-labelledby="unlink-question"
            className="space-y-3"
          >
            <input type="hidden" name="shopId" value={shopId} />
            <p id="unlink-question" className="text-sm">
              {t("unlinkQuestion")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="destructive"
                disabled={unlinkPending}
              >
                {t("unlinkYes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                // The question just appeared: start on the safe answer.
                autoFocus
                disabled={unlinkPending}
                onClick={() => {
                  setConfirming(false);
                  requestAnimationFrame(() => unlinkButton.current?.focus());
                }}
              >
                {t("keep")}
              </Button>
            </div>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${error}`)}
          </p>
        )}
      </div>
    );

  return (
    <div className="space-y-4">
      <p className="font-medium">{t("notLinked")}</p>
      {/* Always there, so a screen reader announces the code when it comes. */}
      <div className="space-y-3" aria-live="polite">
        {codeState.code && (
          <>
            <p className="text-start font-mono text-4xl font-semibold tracking-widest">
              {/* The digits read left to right, but sit at the start of the line. */}
              <span data-testid="telegram-code" dir="ltr">
                {codeState.code}
              </span>
            </p>
            <p className="text-sm text-muted-foreground">{t("valid")}</p>
            <p className="text-sm">
              {t("send")}{" "}
              <code dir="ltr" className="rounded bg-muted px-1.5 py-0.5">
                /link {codeState.code}
              </code>
            </p>
            {botUsername && (
              <a
                className="inline-block py-2 text-sm font-medium underline underline-offset-4"
                href={`https://t.me/${encodeURIComponent(botUsername)}?start=${codeState.code}`}
                target="_blank"
                rel="noreferrer"
              >
                {t("openBot", { bot: botUsername })}
              </a>
            )}
          </>
        )}
      </div>
      <form action={codeAction}>
        <input type="hidden" name="shopId" value={shopId} />
        <Button type="submit" disabled={codePending}>
          {codeState.code ? t("newCode") : t("link")}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      )}
    </div>
  );
}
