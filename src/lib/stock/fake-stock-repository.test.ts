import { FakeStockRepository } from "./fake-stock-repository";
import { stockRepositoryContract } from "./stock-repository.contract";

// The fake acts as an owner of "shop-a". "shop-b" has one product with stock.
const fake = new FakeStockRepository("shop-a");
fake.addProduct("other-product", "shop-b", "piece");
fake.addMovement("other-product", { type: "opening", qty: 10, note: null });

stockRepositoryContract("fake", () => ({
  repo: fake,
  shopId: "shop-a",
  newProduct: async (unit) => {
    const id = crypto.randomUUID();
    fake.addProduct(id, "shop-a", unit);
    return id;
  },
  otherShopProductId: "other-product",
}));
