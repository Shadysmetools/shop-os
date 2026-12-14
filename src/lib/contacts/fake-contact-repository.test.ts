import { contactRepositoryContract } from "./contact-repository.contract";
import { FakeContactRepository } from "./fake-contact-repository";

// The in-memory fake must follow the same rules as the real database.
// One fake holds both shops, like the real database does.
const fake = new FakeContactRepository();

contactRepositoryContract("fake", () => ({
  repo: fake,
  shopId: "shop-a",
  otherShop: { repo: fake, shopId: "shop-b" },
}));
