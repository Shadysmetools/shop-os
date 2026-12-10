import { describe, expect, it } from "vitest";

import type { ProductInput, ProductRepository } from "./product-repository";

// The rules EVERY ProductRepository must follow. The fake runs them in the
// unit tests (pnpm test), the Supabase one against the local database
// (pnpm test:db). If both pass, tests that use the fake can be trusted.

export type ContractSetup = {
  repo: ProductRepository; // acts as an owner of shopId
  shopId: string;
  categoryId: string; // a category of shopId
  otherShop: { repo: ProductRepository; shopId: string; categoryId: string };
  /** On hand of a product of shopId (T-UX-4: the opening quantity). */
  onHand: (productId: string) => Promise<number>;
};

export function productRepositoryContract(
  name: string,
  setup: () => ContractSetup,
) {
  const run = () => crypto.randomUUID().slice(0, 8);
  const input = (extra: Partial<ProductInput> = {}): ProductInput => ({
    nameAr: "جراب",
    nameEn: "Case",
    sku: null,
    barcode: null,
    categoryId: null,
    unit: "piece",
    costPrice: 8000,
    salePrice: 15000,
    minStock: 2.5,
    ...extra,
  });

  describe(`${name}: ProductRepository rules`, () => {
    it("create, then get returns the same product, active", async () => {
      const { repo, shopId, categoryId } = setup();
      const sku = `SKU-${run()}`;
      const created = await repo.create(
        shopId,
        input({ sku, barcode: `B${run()}`, categoryId }),
      );
      if (!created.ok) throw new Error(created.error);
      expect(created.product).toMatchObject({
        shopId,
        sku,
        categoryId,
        costPrice: 8000,
        salePrice: 15000,
        minStock: 2.5,
        isActive: true,
      });
      expect(await repo.get(shopId, created.product.id)).toEqual(
        created.product,
      );
    });

    describe("create with an opening quantity (T-UX-4)", () => {
      it("the opening quantity is the product's stock, in the same step", async () => {
        const { repo, shopId, onHand } = setup();
        const created = await repo.create(shopId, input(), 12);
        if (!created.ok) throw new Error(created.error);
        expect(await onHand(created.product.id)).toBe(12);
      });

      it("kg can have up to 3 decimals", async () => {
        const { repo, shopId, onHand } = setup();
        const created = await repo.create(shopId, input({ unit: "kg" }), 2.5);
        if (!created.ok) throw new Error(created.error);
        expect(await onHand(created.product.id)).toBe(2.5);
      });

      it("0 or nothing: no stock line, on hand 0", async () => {
        const { repo, shopId, onHand } = setup();
        for (const opening of [0, undefined]) {
          const created = await repo.create(shopId, input(), opening);
          if (!created.ok) throw new Error(created.error);
          expect(await onHand(created.product.id)).toBe(0);
        }
      });

      it.each([
        [2.5, "piece", "openingWholeUnits"],
        [-3, "piece", "openingInvalid"],
        [1.2345, "kg", "openingInvalid"],
      ] as const)(
        "a refused opening quantity (%s %s) creates nothing at all",
        async (opening, unit, error) => {
          const { repo, shopId } = setup();
          const sku = `OPEN-${run()}`;
          expect(
            await repo.create(shopId, input({ sku, unit }), opening),
          ).toEqual({ ok: false, error });
          // Not half-saved: the product isn't there either.
          const found = await repo.search(shopId, {
            query: sku,
            page: 1,
            pageSize: 10,
          });
          expect(found.items).toEqual([]);
        },
      );
    });

    it("a SKU or barcode already used in this shop is refused", async () => {
      const { repo, shopId } = setup();
      const sku = `SKU-${run()}`;
      const barcode = `B${run()}`;
      await repo.create(shopId, input({ sku, barcode }));
      expect(await repo.create(shopId, input({ sku }))).toEqual({
        ok: false,
        error: "skuTaken",
      });
      expect(await repo.create(shopId, input({ barcode }))).toEqual({
        ok: false,
        error: "barcodeTaken",
      });
    });

    it("another shop may use the same SKU", async () => {
      const { repo, shopId, otherShop } = setup();
      const sku = `SKU-${run()}`;
      await repo.create(shopId, input({ sku }));
      const other = await otherShop.repo.create(
        otherShop.shopId,
        input({ sku }),
      );
      expect(other.ok).toBe(true);
    });

    it("a category of another shop is refused", async () => {
      const { repo, shopId, otherShop } = setup();
      expect(
        await repo.create(shopId, input({ categoryId: otherShop.categoryId })),
      ).toEqual({ ok: false, error: "categoryNotFound" });
    });

    it("update changes only what is given; a taken SKU is refused", async () => {
      const { repo, shopId } = setup();
      const taken = `SKU-${run()}`;
      await repo.create(shopId, input({ sku: taken }));
      const created = await repo.create(shopId, input({ nameEn: "Old" }));
      if (!created.ok) throw new Error(created.error);
      const id = created.product.id;

      const updated = await repo.update(shopId, id, { salePrice: 16000 });
      if (!updated.ok) throw new Error(updated.error);
      expect(updated.product).toMatchObject({
        salePrice: 16000,
        nameEn: "Old",
      });

      expect(await repo.update(shopId, id, { sku: taken })).toEqual({
        ok: false,
        error: "skuTaken",
      });
    });

    it("the cost can be changed alone, and stays after an archive", async () => {
      const { repo, shopId } = setup();
      const created = await repo.create(
        shopId,
        input({ nameEn: `C ${run()}` }),
      );
      if (!created.ok) throw new Error(created.error);
      const id = created.product.id;

      const edited = await repo.update(shopId, id, { costPrice: 9100 });
      expect(edited.ok && edited.product).toMatchObject({
        costPrice: 9100,
        salePrice: 15000,
      });
      const archived = await repo.archive(shopId, id);
      expect(archived.ok && archived.product.costPrice).toBe(9100);
      expect((await repo.get(shopId, id))?.costPrice).toBe(9100);
    });

    it("archive hides the product from the list, get still finds it", async () => {
      const { repo, shopId } = setup();
      const created = await repo.create(
        shopId,
        input({ nameEn: `A ${run()}` }),
      );
      if (!created.ok) throw new Error(created.error);
      const id = created.product.id;

      const archived = await repo.archive(shopId, id);
      expect(archived.ok && archived.product.isActive).toBe(false);

      const active = await repo.list(shopId);
      expect(active.map((p) => p.id)).not.toContain(id);
      const all = await repo.list(shopId, { includeArchived: true });
      expect(all.map((p) => p.id)).toContain(id);
      expect((await repo.get(shopId, id))?.isActive).toBe(false);
    });

    it("another shop's product is invisible and can't be changed", async () => {
      const { repo, shopId, otherShop } = setup();
      const theirs = await otherShop.repo.create(otherShop.shopId, input());
      if (!theirs.ok) throw new Error(theirs.error);
      const id = theirs.product.id;

      expect(await repo.get(shopId, id)).toBeNull();
      expect((await repo.list(shopId)).map((p) => p.id)).not.toContain(id);
      expect(await repo.update(shopId, id, { salePrice: 1 })).toEqual({
        ok: false,
        error: "notFound",
      });
      expect(await repo.archive(shopId, id)).toEqual({
        ok: false,
        error: "notFound",
      });
      expect((await otherShop.repo.get(otherShop.shopId, id))?.salePrice).toBe(
        15000,
      );
    });

    // Added after code review: places where the fake and the database could
    // behave differently.
    it("an id that isn't a valid id is simply not found", async () => {
      const { repo, shopId } = setup();
      expect(await repo.get(shopId, "not-a-uuid")).toBeNull();
      expect(await repo.update(shopId, "not-a-uuid", { salePrice: 1 })).toEqual(
        { ok: false, error: "notFound" },
      );
      expect(await repo.archive(shopId, "not-a-uuid")).toEqual({
        ok: false,
        error: "notFound",
      });
    });

    it("the list shows the newest product first", async () => {
      const { repo, shopId } = setup();
      const first = await repo.create(shopId, input({ nameEn: "First" }));
      const second = await repo.create(shopId, input({ nameEn: "Second" }));
      if (!first.ok || !second.ok) throw new Error("setup");
      const ids = (await repo.list(shopId)).map((p) => p.id);
      expect(ids.indexOf(second.product.id)).toBeLessThan(
        ids.indexOf(first.product.id),
      );
    });

    it("changing a returned product doesn't change the stored one", async () => {
      const { repo, shopId } = setup();
      const created = await repo.create(shopId, input());
      if (!created.ok) throw new Error(created.error);
      const id = created.product.id;

      created.product.salePrice = 1;
      const got = await repo.get(shopId, id);
      if (got) got.salePrice = 2;
      for (const p of await repo.list(shopId)) p.salePrice = 3;

      expect((await repo.get(shopId, id))?.salePrice).toBe(15000);
    });

    it("an update with a field left out (undefined) keeps the old value", async () => {
      const { repo, shopId } = setup();
      const created = await repo.create(shopId, input({ nameEn: "Keep" }));
      if (!created.ok) throw new Error(created.error);
      const updated = await repo.update(shopId, created.product.id, {
        nameEn: undefined,
        salePrice: 16000,
      });
      expect(updated.ok && updated.product.nameEn).toBe("Keep");
    });
    describe("findByBarcode (T-INV-7)", () => {
      it("finds the product with exactly this barcode, archived too", async () => {
        const { repo, shopId } = setup();
        const barcode = `62${run()}`;
        const made = await repo.create(shopId, input({ barcode }));
        if (!made.ok) throw new Error(made.error);
        await repo.create(shopId, input({ barcode: `${barcode}9` }));

        expect((await repo.findByBarcode(shopId, barcode))?.id).toBe(
          made.product.id,
        );
        // Part of a barcode is not a match.
        expect(await repo.findByBarcode(shopId, barcode.slice(0, -1))).toBe(
          null,
        );
        await repo.archive(shopId, made.product.id);
        expect((await repo.findByBarcode(shopId, barcode))?.isActive).toBe(
          false,
        );
      });

      it("never finds another shop's product", async () => {
        const { shopId, otherShop } = setup();
        const barcode = `62${run()}`;
        await otherShop.repo.create(otherShop.shopId, input({ barcode }));
        expect(await otherShop.repo.findByBarcode(shopId, barcode)).toBe(null);
        const mine = setup();
        expect(await mine.repo.findByBarcode(mine.shopId, barcode)).toBe(null);
      });
    });

    describe("search", () => {
      // Each test makes its own products with a unique word, then searches
      // for that word, so other tests' products never get in the way.
      const page = { page: 1, pageSize: 25 };

      it("finds by English or Arabic name, SKU or barcode, any case", async () => {
        const { repo, shopId } = setup();
        const word = run();
        const made = await Promise.all([
          repo.create(shopId, input({ nameAr: null, nameEn: `Cable ${word}` })),
          repo.create(shopId, input({ nameAr: `شاحن ${word}`, nameEn: null })),
          repo.create(shopId, input({ sku: `SKU-${word}` })),
          repo.create(shopId, input({ barcode: `629${word}` })),
        ]);
        const ids = made.map((m) => (m.ok ? m.product.id : m.error));

        const all = await repo.search(shopId, {
          ...page,
          query: word.toUpperCase(),
        });
        expect(all.items.map((p) => p.id).sort()).toEqual([...ids].sort());
        expect(all.total).toBe(4);

        const arabic = await repo.search(shopId, {
          ...page,
          query: `شاحن ${word}`,
        });
        expect(arabic.items.map((p) => p.id)).toEqual([ids[1]]);
      });

      it("Arabic is found however it's typed: أ/إ/آ, ى, ة, tashkeel (T-INV-9)", async () => {
        const { repo, shopId } = setup();
        const word = run();
        const made = await repo.create(
          shopId,
          input({ nameAr: `شاحن أيفون ${word}`, nameEn: null }),
        );
        const other = await repo.create(
          shopId,
          input({ nameAr: `عُلْبَة إسورة مستشفى ${word}`, nameEn: null }),
        );
        if (!made.ok || !other.ok) throw new Error("not made");

        for (const typed of ["ايفون", "شاحن ايفون", "شاحن أيفون"]) {
          const found = await repo.search(shopId, {
            ...page,
            query: `${typed} ${word}`,
          });
          expect(
            found.items.map((p) => p.id),
            typed,
          ).toEqual([made.product.id]);
        }
        for (const typed of ["علبه", "اسوره", "مستشفي"]) {
          const found = await repo.search(shopId, {
            ...page,
            query: `${typed}`,
          });
          expect(
            found.items.map((p) => p.id),
            typed,
          ).toContain(other.product.id);
        }
      });

      it("filters by category, and leaves out archived products", async () => {
        const { repo, shopId, categoryId } = setup();
        const word = run();
        const inCategory = await repo.create(
          shopId,
          input({ nameEn: `In ${word}`, categoryId }),
        );
        await repo.create(shopId, input({ nameEn: `Out ${word}` }));
        const archived = await repo.create(
          shopId,
          input({ nameEn: `Gone ${word}`, categoryId }),
        );
        if (!inCategory.ok || !archived.ok) throw new Error("setup");
        await repo.archive(shopId, archived.product.id);

        const found = await repo.search(shopId, {
          ...page,
          query: word,
          categoryId,
        });
        expect(found.items.map((p) => p.id)).toEqual([inCategory.product.id]);
        expect(found.total).toBe(1);
      });

      it("pages through results, newest first, with the full total", async () => {
        const { repo, shopId } = setup();
        const word = run();
        const ids: string[] = [];
        for (const n of [1, 2, 3]) {
          const made = await repo.create(
            shopId,
            input({ nameEn: `${word} ${n}` }),
          );
          if (!made.ok) throw new Error(made.error);
          ids.unshift(made.product.id); // newest first
        }

        const first = await repo.search(shopId, {
          query: word,
          page: 1,
          pageSize: 2,
        });
        const second = await repo.search(shopId, {
          query: word,
          page: 2,
          pageSize: 2,
        });
        const past = await repo.search(shopId, {
          query: word,
          page: 9,
          pageSize: 2,
        });
        expect(first.items.map((p) => p.id)).toEqual(ids.slice(0, 2));
        expect(second.items.map((p) => p.id)).toEqual(ids.slice(2));
        expect([first.total, second.total]).toEqual([3, 3]);
        expect(past).toEqual({ items: [], total: 3 });
      });

      it("matches %, _, \\, commas, brackets and quotes as plain text", async () => {
        const { repo, shopId } = setup();
        const word = run();
        // The decoys would match if % _ or \ worked as wildcards/escapes.
        const odd = `50%_off, (new) "${word}" a\\b`;
        const made = await repo.create(shopId, input({ nameEn: odd }));
        await repo.create(shopId, input({ nameEn: `500 off ${word} ab` }));
        if (!made.ok) throw new Error(made.error);

        for (const query of [
          "50%_off",
          `(new) "${word}"`,
          `off, (new`,
          `${word}" a\\b`,
        ]) {
          const found = await repo.search(shopId, { ...page, query });
          expect(
            found.items.map((p) => p.id),
            query,
          ).toEqual([made.product.id]);
        }
      });

      it("never shows another shop's products", async () => {
        const { repo, shopId, otherShop } = setup();
        const word = run();
        await otherShop.repo.create(otherShop.shopId, input({ nameEn: word }));
        const found = await repo.search(shopId, { ...page, query: word });
        expect(found).toEqual({ items: [], total: 0 });
      });
    });
  });
}
