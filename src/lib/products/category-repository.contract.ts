import { describe, expect, it } from "vitest";

import type { CategoryRepository } from "./category-repository";

// The rules EVERY CategoryRepository must follow, like the product contract.
// Each shop starts with the categories named in `names`.

export type CategoryContractSetup = {
  repo: CategoryRepository; // acts as an owner of shopId
  shopId: string;
  names: string[]; // this shop's categories
  otherShopNames: string[]; // another shop's categories
};

export function categoryRepositoryContract(
  name: string,
  setup: () => CategoryContractSetup,
) {
  describe(`${name}: CategoryRepository rules`, () => {
    it("lists this shop's categories, A to Z, never another shop's", async () => {
      const { repo, shopId, names, otherShopNames } = setup();
      const listed = await repo.list(shopId);
      expect(listed.map((c) => c.name)).toEqual(
        [...names].sort((a, b) => a.localeCompare(b)),
      );
      expect(listed.every((c) => c.shopId === shopId && c.id)).toBe(true);
      for (const other of otherShopNames)
        expect(listed.map((c) => c.name)).not.toContain(other);
    });
  });
}
