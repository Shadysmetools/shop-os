import { FakeSalesRepository } from "./fake-sales-repository";
import { salesContract } from "./sales-repository.contract";

salesContract("fake", () => fake);

const repo = new FakeSalesRepository();
const fake = {
  repo,
  shopId: "shop-a",
  newContact: async (name = "Customer") => repo.newContact("shop-a", name),
  newProduct: async (product: Parameters<typeof repo.newProduct>[1]) =>
    repo.newProduct("shop-a", product),
  setPrice: async (id: string, price: number) => repo.setPrice(id, price),
  onHand: async (id: string) => repo.onHand(id),
  reserved: async (id: string) => repo.reserved(id),
  balance: async (id: string) => repo.balance(id),
  setCreditLimit: async (id: string, limit: number) =>
    repo.setCreditLimit(id, limit),
  breakStock: async (id: string, qty: number) => repo.breakStock(id, qty),
  other: {
    contactId: repo.newContact("shop-b", "Other"),
    productId: repo.newProduct("shop-b", { price: 1 }),
  },
};
