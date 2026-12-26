import { contactLedgerContract } from "./contact-ledger-repository.contract";
import { FakeContactLedgerRepository } from "./fake-contact-ledger-repository";

contactLedgerContract("fake", () => {
  const repo = new FakeContactLedgerRepository();
  const otherShopContactId = repo.newContact("shop-b");
  repo.addEntry("shop-b", otherShopContactId, "invoice", 900);
  return {
    repo,
    shopId: "shop-a",
    newContact: async (name, type) => repo.newContact("shop-a", name, type),
    addEntry: async (id, type, amount) =>
      repo.addEntry("shop-a", id, type, amount),
    otherShopContactId,
  };
});
