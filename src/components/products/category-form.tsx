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
import {
  addCategoryAction,
  type CategoryFormState,
} from "@/lib/product-actions";
import { fieldErrors } from "@/lib/validation/auth";
import { categoryNameSchema } from "@/lib/validation/products";

// "Add category" (T-INV-2). Checked here, again in the Server Action, then
// by the database. After a success the box is emptied for the next one; after
// an error ("already have this name") what you typed stays.
// A dropped connection keeps what was typed (#175).
const add = orNoAnswer(addCategoryAction, { formError: "noAnswerCategory" });

export function CategoryForm({ shopId }: { shopId: string }) {
  const t = useTranslations("Products");
  const [state, formAction, pending] = useActionState<
    CategoryFormState,
    FormData
  >(add, {});
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  const errors = clientErrors ?? state.errors ?? {};
  // Off until the page is ready (#167): an early tap would reload the page
  // and lose what was typed.
  const ready = useHydrated();
  const canSend = useSendOnce(state);

  // After a success, empty the box for the next one. Only then: after an
  // error, what you typed stays. And only if it still holds the saved name:
  // something typed while saving isn't thrown away. (Layout effect: see
  // useSendOnce.)
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (state.added && input.current?.value.trim() === state.added)
      input.current.value = "";
  }, [state]);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const found = fieldErrors(
      categoryNameSchema.safeParse({ name: String(data.get("name") ?? "") }),
    );
    if (Object.keys(found).length) {
      setClientErrors(found);
      return;
    }
    if (!canSend()) return;
    setClientErrors(null);
    startTransition(() => formAction(data));
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-wrap items-end gap-2"
    >
      {/* The shop this page was opened for (T-ACC-15): if the owner
          switches shop in another tab, saving here is refused. */}
      <input type="hidden" name="shopId" value={shopId} />

      <div className="min-w-48 flex-1">
        <FormField
          ref={input}
          maxLength={100}
          name="name"
          label={t("categories.nameLabel")}
          autoComplete="off"
          error={errors.name ? t(`errors.${errors.name}`) : undefined}
        />
      </div>
      <Button type="submit" disabled={pending || !ready}>
        {t("categories.add")}
      </Button>
      {state.added && !clientErrors && !state.errors && (
        <p role="status" className="w-full text-sm">
          {/* <bdi>: an English name in Arabic (or the other way round)
              keeps its quotes in the right place. */}
          {t.rich("categories.added", {
            name: state.added,
            b: (chunks) => <bdi>{chunks}</bdi>,
          })}
        </p>
      )}
      {state.formError && !clientErrors && (
        <p role="alert" className="w-full text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
    </form>
  );
}
