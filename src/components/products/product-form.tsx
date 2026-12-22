"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";

import { orNoAnswer } from "@/components/app/or-no-answer";
import { SaveBar } from "@/components/app/save-bar";
import { useSendOnce } from "@/components/app/use-send-once";
import { FormField } from "@/components/auth/form-field";
import { useHydrated } from "@/components/auth/use-hydrated";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  isBelowCost,
  marginPercent,
  parseMoney,
  toMoneyInput,
} from "@/lib/pricing";
import {
  saveProductAction,
  type ProductFormState,
} from "@/lib/product-actions";
import type { Category } from "@/lib/products/category-repository";
import type { SupplierChoice } from "@/lib/purchasing/supplier-choices";
import { readProductForm } from "@/lib/products/product-form";
import { units, type Product } from "@/lib/products/product-repository";
import { fieldErrors } from "@/lib/validation/auth";
import { productInputSchema } from "@/lib/validation/products";

const selectClass =
  "h-11 rounded-lg border border-input bg-transparent px-2.5 text-sm md:h-10";

// Add or edit a product (T-INV-2, PRD 02 "Product form"). Checked here
// first (same rules as the Server Action), then by the action, then by the
// database. The margin and the "below cost" warning update as you type;
// the warning never blocks saving (issue #16).
// T-UX-4: adding shows 3 fields (name, sale price, the quantity you have
// now); everything else is under "More details" (a native <details>:
// works before the page is ready). Editing shows every field and no
// quantity (stock changes go through "Adjust stock").
// A dropped connection keeps what was typed (#175). A new product could be
// added twice, so check first; an edit can just be saved again.
const add = orNoAnswer(saveProductAction, { formError: "noAnswerCheck" });
const edit = orNoAnswer(saveProductAction, { formError: "noAnswer" });

export function ProductForm({
  product,
  categories,
  suppliers,
  decimals,
  shopId,
  initialBarcode,
}: {
  product?: Product; // missing = a new product
  initialBarcode?: string; // a new product from an unknown scan (T-INV-7)
  categories: Category[];
  suppliers: SupplierChoice[]; // for the default supplier (T-PUR-1)
  decimals: number; // of the shop's currency: 2 for EGP
  shopId: string;
}) {
  const t = useTranslations("Products");
  const [state, formAction, pending] = useActionState<
    ProductFormState,
    FormData
  >(product ? edit : add, {});
  const [clientErrors, setClientErrors] = useState<Record<
    string,
    string
  > | null>(null);
  // While saving, hide the last answer's errors: they may already be fixed.
  const errors = clientErrors ?? (pending ? {} : (state.errors ?? {}));

  // Errors found: move to the first wrong field, so on a phone you see it.
  // A wrong field inside a closed "More details" opens it first.
  const form = useRef<HTMLFormElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const wrong = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    // "Whole numbers only" for the opening quantity: the way out may be the
    // unit (sold by kg?), which is in there too.
    const unitProblem =
      (clientErrors ?? state.errors)?.openingStock === "openingWholeUnits";
    if (
      details.current &&
      (unitProblem || details.current.contains(wrong ?? null))
    )
      details.current.open = true;
    wrong?.focus();
  }, [clientErrors, state]);
  const err = (field: string) =>
    errors[field] ? t(`errors.${errors[field]}`) : undefined;
  const isNew = !product;
  // Off until the page is ready (#167): an early tap would reload the page
  // and lose what was typed.
  const ready = useHydrated();
  const canSend = useSendOnce(state);

  const money = (piastres?: number | null) =>
    piastres === undefined || piastres === null
      ? ""
      : toMoneyInput(piastres, decimals);
  const [cost, setCost] = useState(money(product?.costPrice));
  const [price, setPrice] = useState(money(product?.salePrice));
  // The boxes keep their own text (defaultValue); cost and price are copies,
  // for the margin. With value={...}, React would empty what was typed
  // before the page was ready (#167). So read the boxes once at the start.
  const costBox = useRef<HTMLInputElement>(null);
  const priceBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (costBox.current) setCost(costBox.current.value);
    if (priceBox.current) setPrice(priceBox.current.value);
  }, []);
  const costMinor = parseMoney(cost, decimals);
  const priceMinor = parseMoney(price, decimals);
  // No cost typed: no margin (an empty cost counts as 0, and "Margin:
  // 100%" would be wrong for nearly every product).
  const margin =
    cost.trim() !== "" && costMinor !== null && priceMinor !== null
      ? marginPercent(costMinor, priceMinor)
      : null;
  const belowCost =
    costMinor !== null &&
    priceMinor !== null &&
    isBelowCost(costMinor, priceMinor);

  // We submit by hand (not <form action>), so React doesn't empty the form
  // when the server answers "SKU already used": what you typed stays.
  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const { input, errors: found } = readProductForm(data, decimals);
    if (!Object.keys(found).length)
      Object.assign(found, fieldErrors(productInputSchema.safeParse(input)));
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
      ref={form}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
    >
      {/* The shop this page was opened for (T-ACC-15): if the owner
          switches shop in another tab, saving here is refused. */}
      <input type="hidden" name="shopId" value={shopId} />
      {product && <input type="hidden" name="id" value={product.id} />}

      <FormField
        name="nameAr"
        label={t("form.name")}
        // No dir: it follows the page (right-to-left in Arabic).
        maxLength={200}
        defaultValue={product?.nameAr ?? ""}
        error={err("nameAr")}
        hint={t("form.nameHint")}
      />
      <FormField
        name="salePrice"
        label={t("form.salePrice")}
        dir="ltr"
        inputMode="decimal"
        ref={priceBox}
        defaultValue={money(product?.salePrice)}
        onChange={(e) => setPrice(e.target.value)}
        error={err("salePrice")}
      />
      {isNew && (
        <FormField
          name="openingStock"
          label={t("form.openingStock")}
          dir="ltr"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={20}
          error={err("openingStock")}
          hint={t("form.openingStockHint")}
        />
      )}

      {/* Open when editing, or when a scanned barcode was passed in. */}
      <details
        ref={details}
        open={!isNew || Boolean(initialBarcode)}
        className="group rounded-lg border"
      >
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 font-medium">
          {t("form.moreDetails")}
          {/* The arrow: flex hides the browser's own marker. */}
          <span
            aria-hidden="true"
            className="text-muted-foreground transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t p-4 sm:p-6">
          <FormField
            name="nameEn"
            label={t("form.nameEn")}
            dir="ltr"
            maxLength={200}
            defaultValue={product?.nameEn ?? ""}
            error={err("nameEn")}
          />
          <FormField
            name="sku"
            label={t("form.sku")}
            dir="ltr"
            autoComplete="off"
            maxLength={50}
            defaultValue={product?.sku ?? ""}
            error={err("sku")}
          />
          <FormField
            name="barcode"
            label={t("form.barcode")}
            dir="ltr"
            autoComplete="off"
            maxLength={50}
            defaultValue={product?.barcode ?? initialBarcode ?? ""}
            error={err("barcode")}
            hint={t("form.barcodeHint")}
            // A scanner ends with Enter: don't let it submit the whole form.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="categoryId">{t("form.category")}</Label>
              <select
                id="categoryId"
                name="categoryId"
                defaultValue={product?.categoryId ?? ""}
                aria-invalid={errors.categoryId ? true : undefined}
                aria-describedby={
                  errors.categoryId ? "categoryId-error" : undefined
                }
                className={selectClass}
              >
                <option value="">{t("form.noCategory")}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {errors.categoryId && (
                <p id="categoryId-error" className="text-sm text-destructive">
                  {err("categoryId")}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="defaultSupplierId">{t("form.supplier")}</Label>
              <select
                id="defaultSupplierId"
                name="defaultSupplierId"
                defaultValue={product?.defaultSupplierId ?? ""}
                aria-invalid={errors.defaultSupplierId ? true : undefined}
                aria-describedby={
                  errors.defaultSupplierId
                    ? "defaultSupplierId-error"
                    : "defaultSupplierId-hint"
                }
                className={selectClass}
              >
                <option value="">{t("form.noSupplier")}</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {errors.defaultSupplierId ? (
                <p
                  id="defaultSupplierId-error"
                  className="text-sm text-destructive"
                >
                  {err("defaultSupplierId")}
                </p>
              ) : (
                <p
                  id="defaultSupplierId-hint"
                  className="text-sm text-muted-foreground"
                >
                  {t("form.supplierHint")}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="unit">{t("form.unit")}</Label>
              <select
                id="unit"
                name="unit"
                defaultValue={product?.unit ?? "piece"}
                aria-invalid={errors.unit ? true : undefined}
                aria-describedby={errors.unit ? "unit-error" : undefined}
                className={selectClass}
              >
                {units.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`form.units.${unit}`)}
                  </option>
                ))}
              </select>
              {errors.unit && (
                <p id="unit-error" className="text-sm text-destructive">
                  {err("unit")}
                </p>
              )}
            </div>
          </div>
          <FormField
            name="costPrice"
            label={t("form.costPrice")}
            dir="ltr"
            inputMode="decimal"
            ref={costBox}
            defaultValue={money(product?.costPrice)}
            onChange={(e) => setCost(e.target.value)}
            error={err("costPrice")}
          />
          <FormField
            name="minStock"
            label={t("form.minStock")}
            dir="ltr"
            inputMode="decimal"
            defaultValue={product ? String(product.minStock) : ""}
            error={err("minStock")}
            hint={t("form.minStockHint")}
          />
        </div>
      </details>
      <div className="flex flex-col gap-1 text-sm">
        {margin !== null && (
          <p>
            {/* <bdi dir="ltr">: keeps the minus of "-25%" on the left in Arabic. */}
            {t.rich("form.margin", {
              percent: margin,
              n: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
            })}
          </p>
        )}
        {/* Only the warning is read aloud (the margin changes on every
            key). The live region is always there, so the warning is heard
            when it appears. */}
        <div aria-live="polite">
          {belowCost && (
            <p className="rounded-lg border border-amber-500/50 bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {t("form.belowCost")}
            </p>
          )}
        </div>
      </div>

      {state.formError && !clientErrors && !pending && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.formError}`)}
        </p>
      )}
      <SaveBar>
        <Button
          type="submit"
          disabled={pending || !ready}
          className="h-12 flex-1 md:h-10 md:flex-none"
        >
          {t("form.save")}
        </Button>
        <Link
          href="/app/products"
          className={buttonVariants({
            variant: "outline",
            className: "h-12 md:h-10",
          })}
        >
          {t("form.cancel")}
        </Link>
      </SaveBar>
    </form>
  );
}
