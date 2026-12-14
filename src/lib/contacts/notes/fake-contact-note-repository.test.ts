import { contactNoteContract } from "./contact-note-repository.contract";
import { FakeContactNoteRepository } from "./fake-contact-note-repository";

contactNoteContract("fake", () => {
  const repo = new FakeContactNoteRepository();
  const otherShopContactId = repo.newContact("shop-b");
  void repo.add("shop-b", otherShopContactId, "secret");
  return {
    repo,
    shopId: "shop-a",
    newContact: async () => repo.newContact("shop-a"),
    otherShopContactId,
  };
});
