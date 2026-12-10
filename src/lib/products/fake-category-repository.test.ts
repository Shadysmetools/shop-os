import { categoryRepositoryContract } from "./category-repository.contract";
import { FakeCategoryRepository } from "./fake-category-repository";

// One fake holds both shops, like the real database does.
const fake = new FakeCategoryRepository([
  { id: "c1", shopId: "shop-a", name: "Chargers" },
  { id: "c2", shopId: "shop-a", name: "Cables" },
  { id: "c3", shopId: "shop-b", name: "Lipstick" },
]);

categoryRepositoryContract("fake", () => ({
  repo: fake,
  shopId: "shop-a",
  names: ["Chargers", "Cables"],
  otherShop: { repo: fake, shopId: "shop-b", names: ["Lipstick"] },
}));
