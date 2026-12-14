"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { Button } from "@/components/ui/button";
import { deleteNoteAction, type NoteFormState } from "@/lib/contact-actions";

// "Delete" on a note (T-CON-5), with a question first: a deleted note can't
// come back. Same pattern as removing a member (T-ACC-14).
// A dropped connection keeps what was typed (#175).
const remove = orNoAnswer(deleteNoteAction, { formError: "noAnswerStep" });

export function DeleteNote({
  shopId,
  contactId,
  noteId,
}: {
  shopId: string;
  contactId: string;
  noteId: string;
}) {
  const t = useTranslations("Contacts");
  const [state, action, pending] = useActionState<NoteFormState, FormData>(
    remove,
    {},
  );
  const [confirming, setConfirming] = useState(false);
  // "Keep" puts the focus back on Delete, so keyboard and screen-reader
  // users don't lose their place.
  const deleteButton = useRef<HTMLButtonElement>(null);
  const keep = () => {
    setConfirming(false);
    requestAnimationFrame(() => deleteButton.current?.focus());
  };

  // Once deleted, this row is gone, and the focus with it: move it to the
  // "Notes" heading, not back to the top of the page. (An effect's cleanup
  // runs when the row goes.)
  const deleting = useRef(false);
  useEffect(() => {
    if (state.formError) deleting.current = false;
  }, [state]);
  useEffect(
    () => () => {
      if (!deleting.current) return;
      // Already somewhere else (typing the next note): leave the focus there.
      if (document.activeElement !== document.body) return;
      const heading = document.getElementById("notes");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus();
    },
    [],
  );

  return (
    <div className="flex flex-col items-start gap-2">
      {!confirming ? (
        <Button
          ref={deleteButton}
          type="button"
          variant="outline"
          size="sm"
          aria-describedby={`note-${noteId}`}
          onClick={() => setConfirming(true)}
        >
          {t("notes.delete")}
        </Button>
      ) : (
        <form
          action={action}
          onSubmit={() => (deleting.current = true)}
          role="group"
          aria-label={t("notes.confirm")}
          className="flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="shopId" value={shopId} />
          <input type="hidden" name="contactId" value={contactId} />
          <input type="hidden" name="noteId" value={noteId} />
          <span className="text-sm">{t("notes.confirm")}</span>
          <Button
            type="submit"
            variant="destructive"
            size="sm"
            disabled={pending}
          >
            {t("notes.confirmYes")}
          </Button>
          {/* The focus starts on the safe choice. */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            autoFocus
            disabled={pending} // too late: it's being deleted
            onClick={keep}
          >
            {t("notes.keep")}
          </Button>
        </form>
      )}
      {state.formError && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </div>
  );
}
