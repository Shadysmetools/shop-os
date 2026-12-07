import { describe, expect, it } from "vitest";

import { addCategory } from "./category-form";
import { FakeCategoryRepository } from "./fake-category-repository";

// T-INV-2: the "Add category" form → CategoryRepository.

const shop = "shop-a";
const form = (name: string) => {
  const data = new FormData();
  data.set("name", name);
  return data;
};

describe("addCategory", () => {
  it("adds a category, trimmed", async () => {
    const repo = new FakeCategoryRepository();
    const result = await addCategory(repo, shop, form("  Chargers \n"));
    expect(result.ok && result.category.name).toBe("Chargers");
    expect((await repo.list(shop)).map((c) => c.name)).toEqual(["Chargers"]);
  });

  it.each([
    ["", "categoryNameRequired"],
    ["   ", "categoryNameRequired"],
    ["x".repeat(101), "categoryNameTooLong"],
  ])("refuses %j (%s)", async (name, key) => {
    const repo = new FakeCategoryRepository();
    expect(await addCategory(repo, shop, form(name))).toEqual({
      ok: false,
      errors: { name: key },
    });
    expect(await repo.list(shop)).toEqual([]);
  });

  it("a name the shop already has is an error on the name field", async () => {
    const repo = new FakeCategoryRepository();
    await addCategory(repo, shop, form("Cables"));
    expect(await addCategory(repo, shop, form(" Cables"))).toEqual({
      ok: false,
      errors: { name: "categoryNameTaken" },
    });
  });
});
