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
  });
}
