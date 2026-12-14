"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { startTransition, useActionState, useRef, useState } from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { useSendOnce } from "@/components/app/use-send-once";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  importProductsAction,
  previewImportAction,
  type ImportState,
} from "@/lib/import-actions";

// T-INV-5: choose a CSV → Preview (nothing saved) → Import the good rows.
// The file stays in the browser and is sent again for the import, which
// checks everything again.
export function ImportForm({ shopId }: { shopId: string }) {
  const t = useTranslations("Products.import");
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label
          id="import-file-label"
          htmlFor="import-file"
          className="font-semibold"
        >
          {t("file")}
        </label>
        {/* The real file input is hidden and our button opens it (T-UX-1):
            the browser's own "Choose File / No file chosen" is English
            whatever the page language is. */}
        <input
          ref={fileInput}
          id="import-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          // Forget the last pick: otherwise the browser ignores the same file
          // picked again after fixing it in Excel. (We keep our copy in
          // `file`, so Cancel changes nothing.)
          onClick={(e) => {
            e.currentTarget.value = "";
          }}
          className="hidden"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            aria-describedby="import-file-label import-file-name"
            onClick={() => fileInput.current?.click()}
          >
            {file ? t("fileChange") : t("fileChoose")}
          </Button>
          <span
            id="import-file-name"
            dir="auto"
            className="min-w-0 wrap-anywhere text-sm text-muted-foreground"
          >
            {file?.name ?? t("fileNone")}
          </span>
        </div>
      </div>
      {/* A new file starts over: the steps below forget the old preview. */}
      {file && (
        <ImportSteps
          key={`${file.name}-${file.size}-${file.lastModified}`}
          file={file}
          shopId={shopId}
        />
      )}
    </section>
  );
}

// A dropped connection keeps the file and the preview (#175).
const readFile = orNoAnswer(previewImportAction, {
  formError: "noAnswerPreview",
});
const importFile = orNoAnswer(importProductsAction, {
  formError: "noAnswerCheck",
});

function ImportSteps({ file, shopId }: { file: File; shopId: string }) {
  const t = useTranslations("Products.import");
  const tErrors = useTranslations("Products.errors");
  const [preview, previewAction, previewing] = useActionState<
    ImportState,
    FormData
  >(readFile, {});
  const [result, importAction, importing] = useActionState<
    ImportState,
    FormData
  >(importFile, {});

  const canImport = useSendOnce(result);
  // Show the error of whichever step ran last: an old import error must
  // not stay on screen after a new preview.
  const [last, setLast] = useState<"preview" | "import">("preview");
  const send = (step: "preview" | "import") => {
    if (step === "import" && !canImport()) return;
    setLast(step);
    const action = step === "preview" ? previewAction : importAction;
    const data = new FormData();
    data.set("file", file);
    data.set("shopId", shopId);
    startTransition(() => action(data));
  };
  const rowErrors = (errors: string[]) =>
    errors.map((key) => tErrors(key)).join(" · ");

  if (result.imported !== undefined) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p className="font-semibold">{t("done", { count: result.imported })}</p>
        {!!result.skipped && (
          <p className="text-sm text-muted-foreground">
            {t("skipped", { count: result.skipped })}
          </p>
        )}
        <Link href="/app/products" className={buttonVariants()}>
          {t("viewProducts")}
        </Link>
      </div>
    );
  }

  const p = preview.preview;
  const formError = last === "import" ? result.formError : preview.formError;
  return (
    <div className="flex flex-col gap-4">
      <Button
        type="button"
        variant={p ? "outline" : "default"}
        disabled={previewing || importing}
        onClick={() => send("preview")}
        className="self-start"
      >
        {previewing ? t("previewing") : t("preview")}
      </Button>
      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${formError}`)}
        </p>
      )}

      {p && (
        <>
          <p role="status">
            {t("summary", {
              ready: p.ready,
              total: p.total,
              problems: p.total - p.ready,
            })}
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("previewCaption")}</caption>
              <thead className="bg-muted/50 text-start">
                <tr>
                  <th className="p-2 text-start">{t("row")}</th>
                  <th className="p-2 text-start">{t("name")}</th>
                  <th className="p-2 text-start">{t("sku")}</th>
                  <th className="p-2 text-start">{t("salePrice")}</th>
                  <th className="p-2 text-start">{t("openingStock")}</th>
                  <th className="p-2 text-start">{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {p.rows.map((row) => (
                  <tr key={row.line} className="border-t">
                    <td className="p-2">{row.line}</td>
                    <td className="p-2">
                      {row.cells.nameAr || row.cells.nameEn}
                    </td>
                    <td className="p-2" dir="ltr">
                      {row.cells.sku}
                    </td>
                    <td className="p-2">{row.cells.salePrice}</td>
                    <td className="p-2">{row.cells.openingStock}</td>
                    <td
                      className={
                        row.errors.length
                          ? "p-2 text-destructive"
                          : "p-2 text-muted-foreground"
                      }
                    >
                      {row.errors.length ? rowErrors(row.errors) : t("ok")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {p.problems.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 id="problems-title" className="font-semibold">
                {t("problemsTitle", { count: p.problems.length })}
              </h2>
              <ul
                aria-labelledby="problems-title"
                className="flex max-h-64 flex-col gap-1 overflow-y-auto text-sm"
              >
                {p.problems.map((problem) => (
                  <li key={problem.line}>
                    <span className="font-semibold">
                      {t("rowNumber", { line: problem.line })}
                    </span>{" "}
                    <span className="text-destructive">
                      {rowErrors(problem.errors)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Button
            type="button"
            size="lg"
            disabled={p.ready === 0 || importing || previewing}
            onClick={() => send("import")}
            className="self-start"
          >
            {importing ? t("importing") : t("import", { count: p.ready })}
          </Button>
        </>
      )}
    </div>
  );
}
