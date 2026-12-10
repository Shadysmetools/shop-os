import { FakeStockAlertRepository } from "./fake-stock-alert-repository";
import { stockAlertRepositoryContract } from "./stock-alert-repository.contract";

// The fake acts as a member of "shop-a". "shop-b" has one low product.
const fake = new FakeStockAlertRepository("shop-a");
fake.addProduct("other-product", "shop-b", 5);

stockAlertRepositoryContract("fake", () => ({
  repo: fake,
  shopId: "shop-a",
  newProduct: async (minStock, nameEn) => {
    const id = crypto.randomUUID();
    fake.addProduct(id, "shop-a", minStock, 0, nameEn);
    return id;
  },
  move: async (id, qty) => fake.move(id, qty),
  setMinStock: async (id, minStock) => fake.setMinStock(id, minStock),
  archive: async (id) => fake.archive(id),
  otherShopProductId: "other-product",
  otherShopId: "shop-b",
}));
