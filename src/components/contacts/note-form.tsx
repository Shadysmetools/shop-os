"use client";

import { useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { Button } from "@/components/ui/button";
import { addNoteAction, type NoteFormState } from "@/lib/contact-actions";
import { fieldErrors } from "@/lib/validation/auth";
import { noteSchema } from "@/lib/validation/contacts";

// "Add note" on a contact's page (T-CON-5). Checked here, again in the
// Server Action, then by the database. Sent only by JavaScript, once per tap
// (useSendOnce); until the page is ready the button is off (#167).
// A dropped connection keeps what was typed (#175).
const add = orNoAnswer(addNoteAction, { formError: "noAnswerCheck" });

export function NoteForm({
  shopId,
  contactId,
}: {
  shopId: string;
  contactId: string;
}) {
  const t = useTranslations("Contacts");
  const [state, formAction, pending] = useActionState<NoteFormState, FormData>(
    add,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));
  const ready = useHydrated();
  const canSend = useSendOnce(state);

  // After a success, empty the box. Only if it still holds what was sent:
  // something typed while saving isn't thrown away. (Layout effect: see
  // useSendOnce.)
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef("");
  useLayoutEffect(() => {
    if (state.saved && input.current?.value === sent.current)
      input.current.value = "";
  }, [state]);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = String(data.get("body") ?? "");
    const parsed = noteSchema.safeParse({ body });
    if (!parsed.success) {
      setClientErrors(fieldErrors(parsed));
      return;
    }
    if (!canSend()) return;
    setClientErrors(null);
    sent.current = body;
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <input type="hidden" name="shopId" value={shopId} />
      <input type="hidden" name="contactId" value={contactId} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <FormField
            ref={input}
            name="body"
            label={t("notes.label")}
            placeholder={t("notes.placeholder")}
            // No maxLength: it would quietly cut a long paste. The check says
            // "too long" instead.
            autoComplete="off"
            error={errors.body ? t(`errors.${errors.body}`) : undefined}
          />
        </div>
        <Button type="submit" disabled={pending || !ready} className="h-11">
          {t("notes.add")}
        </Button>
      </div>
      {/* Always there, so a screen reader hears it when it fills. */}
      <p role="status" className="text-sm">
        {state.saved && !clientErrors && !pending ? t("notes.added") : null}
      </p>
      {state.formError && !clientErrors && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </form>
  );
}
