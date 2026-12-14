import { describe, expect, it } from "vitest";

import { contactSearchSchema } from "@/lib/validation/contacts";

import { saveContact } from "./contact-form";
import { FakeContactRepository } from "./fake-contact-repository";

// T-CON-2: the add/edit contact form, with the in-memory repository.

const shop = "shop-a";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const basic = { name: "الأسطى محمود", phone: "01001234567", type: "customer" };
const everything = {
  ...basic,
  type: "both",
  email: "m@example.com",
  address: "Giza",
  taxId: "123-456",
  creditLimit: "٥٠٠٠",
};

async function saved(fields: Record<string, string>) {
  const repo = new FakeContactRepository();
  const result = await saveContact(repo, shop, form(fields), 2);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return { repo, contact: result.contact };
}
const errorsFor = async (fields: Record<string, string>) => {
  const result = await saveContact(
    new FakeContactRepository(),
    shop,
    form(fields),
    2,
  );
  return result.ok ? {} : result.errors;
};

describe("saveContact: add", () => {
  it("a name and a phone are enough; the rest is empty", async () => {
    const { contact } = await saved({
      name: " Mahmoud ",
      phone: "01001234567",
    });
    expect(contact).toMatchObject({
      name: "Mahmoud",
      phone: "+201001234567",
      type: "customer",
      email: null,
      address: null,
      taxId: null,
      creditLimit: null,
    });
  });

  it("every field; the credit limit is typed in pounds, saved in piastres", async () => {
    const { contact } = await saved(everything);
    expect(contact).toMatchObject({
      type: "both",
      email: "m@example.com",
      address: "Giza",
      taxId: "123-456",
      creditLimit: 500000,
    });
  });

  it("an empty credit limit is 'no limit', 0 is 'no credit'", async () => {
    expect(
      (await saved({ ...basic, creditLimit: " " })).contact.creditLimit,
    ).toBeNull();
    expect(
      (await saved({ ...basic, creditLimit: "0" })).contact.creditLimit,
    ).toBe(0);
  });

  it.each([
    [{ name: "  " }, { name: "nameRequired" }],
    [{ name: "x".repeat(201) }, { name: "nameTooLong" }],
    [{ phone: "" }, { phone: "phoneRequired" }],
    [{ phone: "0100" }, { phone: "phoneInvalid" }],
    [{ type: "friend" }, { type: "typeInvalid" }],
    [{ email: "nope" }, { email: "emailInvalid" }],
    [{ address: "x".repeat(201) }, { address: "addressTooLong" }],
    [{ taxId: "x".repeat(51) }, { taxId: "taxIdTooLong" }],
    [{ creditLimit: "-5" }, { creditLimit: "creditLimitInvalid" }],
    [{ creditLimit: "lots" }, { creditLimit: "creditLimitInvalid" }],
  ])("%j -> %j", async (fields, errors) => {
    expect(await errorsFor({ ...basic, ...fields })).toEqual(errors);
  });

  it("shows every problem at once, also next to a bad credit limit", async () => {
    expect(await errorsFor({ name: "", phone: "", creditLimit: "x" })).toEqual({
      name: "nameRequired",
      phone: "phoneRequired",
      creditLimit: "creditLimitInvalid",
    });
  });

  it("a phone already used is an error on the phone", async () => {
    const { repo } = await saved(basic);
    expect(
      await saveContact(repo, shop, form({ ...basic, name: "Other" }), 2),
    ).toEqual({ ok: false, errors: { phone: "phoneTaken" } });
  });
});

describe("saveContact: edit", () => {
  it("changes the contact; an emptied field is cleared", async () => {
    const { repo, contact } = await saved(everything);
    const result = await saveContact(
      repo,
      shop,
      form({ ...everything, name: "New", email: "", creditLimit: "" }),
      2,
      contact.id,
    );
    expect(result).toEqual({
      ok: true,
      contact: { ...contact, name: "New", email: null, creditLimit: null },
    });
  });

  // An edit page left open must not undo what someone else saved meanwhile.
  it("only what I changed is saved", async () => {
    const { repo, contact } = await saved(basic);
    await repo.update(shop, contact.id, {
      creditLimit: 500000,
      address: "Giza",
    });
    const opened = {
      ...basic,
      email: "",
      address: "",
      taxId: "",
      creditLimit: "",
    };
    const before = Object.fromEntries(
      Object.entries(opened).map(([key, value]) => [`before.${key}`, value]),
    );
    const result = await saveContact(
      repo,
      shop,
      form({ ...opened, ...before, name: "Fixed name" }),
      2,
      contact.id,
    );
    expect(result).toMatchObject({
      ok: true,
      contact: { name: "Fixed name", address: "Giza", creditLimit: 500000 },
    });
  });

  it("a cashier's form has no credit limit: it stays as it was", async () => {
    const { repo, contact } = await saved(everything);
    const result = await saveContact(repo, shop, form(basic), 2, contact.id);
    expect(result.ok && result.contact.creditLimit).toBe(500000);
  });

  it("a contact that isn't there: an error for the whole form", async () => {
    expect(
      await saveContact(
        new FakeContactRepository(),
        shop,
        form(basic),
        2,
        "gone",
      ),
    ).toEqual({ ok: false, errors: { form: "notFound" } });
  });
});

describe("contactSearchSchema: the list's address (?type=&q=&page=)", () => {
  it.each([
    [{}, { type: null, q: "", page: 1 }],
    [
      { type: "supplier", q: " احمد\u0000 ", page: "3" },
      { type: "supplier", q: "احمد", page: 3 },
    ],
    [
      { type: "both", page: "-1" },
      { type: null, q: "", page: 1 },
    ],
    [
      { type: ["customer", "x"], page: "abc" },
      { type: "customer", q: "", page: 1 },
    ],
  ])("%j -> %j", (params, expected) => {
    expect(contactSearchSchema.parse(params)).toEqual(expected);
  });
});
