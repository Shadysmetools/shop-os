import { FakeProductRepository } from "./fake-product-repository";
import { productRepositoryContract } from "./product-repository.contract";

// The in-memory fake must follow the same rules as the real database.
// One fake holds both shops, like the real database does.
const fake = new FakeProductRepository({
  categories: [
    { shopId: "shop-a", id: "cat-a" },
    { shopId: "shop-b", id: "cat-b" },
  ],
});

productRepositoryContract("fake", () => ({
  repo: fake,
  shopId: "shop-a",
  categoryId: "cat-a",
  otherShop: { repo: fake, shopId: "shop-b", categoryId: "cat-b" },
  onHand: async (productId) => fake.openingStockOf(productId),
}));
