import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { Who } from "@/components/app/who";
import { buttonVariants } from "@/components/ui/button";
import type { ContactNote } from "@/lib/contacts/notes/contact-note-repository";
import { formatDateTime } from "@/lib/format-stock";
import { NOTES_MAX, NOTES_STEP } from "@/lib/validation/contacts";

import { DeleteNote } from "./delete-note";
import { NoteForm } from "./note-form";

// A contact's notes (T-CON-5, PRD 03 CON-5): add one, then the list, newest
// first, with who wrote each and when.
export async function ContactNotes({
  notes,
  more,
  shown,
  shopId,
  contactId,
  canDeleteAny,
  locale,
}: {
  notes: ContactNote[];
  more: boolean; // there are older ones
  shown: number; // how many the page asked for
  shopId: string;
  contactId: string;
  canDeleteAny: boolean; // owner and manager; everyone deletes their own
  locale: "ar" | "en";
}) {
  const t = await getTranslations("Contacts.notes");
  const tStock = await getTranslations("Stock"); // the words for "who"

  return (
    <div className="flex flex-col gap-3">
      <NoteForm shopId={shopId} contactId={contactId} />
      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul
          aria-label={t("title")}
          className="divide-y rounded-xl border bg-card shadow-sm"
        >
          {notes.map((note) => (
            <li
              key={note.id}
              className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1 basis-56 text-muted-foreground">
                {/* <bdi>: an English note in Arabic (or the other way
                    round) reads in its own direction. */}
                <p
                  id={`note-${note.id}`}
                  className="text-base break-words text-foreground"
                >
                  <bdi>{note.body}</bdi>
                </p>
                <p>{formatDateTime(note.createdAt, locale)}</p>
                <Who
                  by={note}
                  deleted={tStock("deletedUser")}
                  someone={tStock("someone")}
                />
              </div>
              {(note.mine || canDeleteAny) && (
                <DeleteNote
                  shopId={shopId}
                  contactId={contactId}
                  noteId={note.id}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {more &&
        (shown < NOTES_MAX ? (
          <Link
            href={`/app/contacts/${contactId}?notes=${Math.min(shown + NOTES_STEP, NOTES_MAX)}`}
            scroll={false}
            className={buttonVariants({
              variant: "outline",
              className: "self-start",
            })}
          >
            {t("loadMore")}
          </Link>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("latest", { count: NOTES_MAX })}
          </p>
        ))}
    </div>
  );
}
