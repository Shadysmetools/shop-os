import { describe, expect, it } from "vitest";

import type { Contact } from "@/lib/contacts/contact-repository";

import { supplierChoices } from "./supplier-choices";

const contact = (over: Partial<Contact>): Contact =>
  ({
    id: crypto.randomUUID(),
    shopId: "s",
    type: "supplier",
    name: "x",
    isActive: true,
    createdAt: "",
    ...over,
  }) as Contact;

describe("supplierChoices", () => {
  it("active suppliers and both, by name; not customers or archived ones", () => {
    const list = [
      contact({ name: "Nile" }),
      contact({ name: "Delta", type: "both" }),
      contact({ name: "Mahmoud", type: "customer" }),
      contact({ name: "Old", isActive: false }),
    ];
    expect(supplierChoices(list).map((c) => c.name)).toEqual(["Delta", "Nile"]);
  });

  it("keeps the product's own supplier even when it was archived", () => {
    const old = contact({ name: "Old", isActive: false });
    expect(supplierChoices([old], old.id)).toEqual([
      { id: old.id, name: "Old" },
    ]);
  });
});
