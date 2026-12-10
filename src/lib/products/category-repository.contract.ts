import { describe, expect, it } from "vitest";

import type { CategoryRepository } from "./category-repository";

// The rules EVERY CategoryRepository must follow, like the product contract.
// Each shop starts with the categories named in `names`; tests may add more.

export type CategoryContractSetup = {
  repo: CategoryRepository; // acts as an owner of shopId
  shopId: string;
  names: string[]; // this shop's categories at the start
  otherShop: { repo: CategoryRepository; shopId: string; names: string[] };
};

export function categoryRepositoryContract(
  name: string,
  setup: () => CategoryContractSetup,
) {
  const run = () => crypto.randomUUID().slice(0, 8);

  describe(`${name}: CategoryRepository rules`, () => {
    it("lists this shop's categories, A to Z, never another shop's", async () => {
      const { repo, shopId, names, otherShop } = setup();
      const listed = (await repo.list(shopId)).map((c) => c.name);
      expect(listed).toEqual(expect.arrayContaining(names));
      expect(listed).toEqual([...listed].sort((a, b) => a.localeCompare(b)));
      for (const other of otherShop.names) expect(listed).not.toContain(other);
    });

    it("create adds a category to this shop's list", async () => {
      const { repo, shopId } = setup();
      const name = `Chargers ${run()}`;
      const created = await repo.create(shopId, name);
      if (!created.ok) throw new Error(created.error);
      expect(created.category).toMatchObject({ shopId, name });
      expect(await repo.list(shopId)).toContainEqual(created.category);
    });

    it("a name already used in this shop is refused; another shop may use it", async () => {
      const { repo, shopId, otherShop } = setup();
      const name = `Cables ${run()}`;
      expect((await repo.create(shopId, name)).ok).toBe(true);
      expect(await repo.create(shopId, name)).toEqual({
        ok: false,
        error: "nameTaken",
      });
      expect((await otherShop.repo.create(otherShop.shopId, name)).ok).toBe(
        true,
      );
    });

    it("the same name in other letter case is the same category (T-INV-9)", async () => {
      const { repo, shopId } = setup();
      const name = `Chargers ${run()}`;
      expect((await repo.create(shopId, name)).ok).toBe(true);
      for (const same of [name.toLowerCase(), name.toUpperCase()])
        expect(await repo.create(shopId, same)).toEqual({
          ok: false,
          error: "nameTaken",
        });
    });
  });
}
