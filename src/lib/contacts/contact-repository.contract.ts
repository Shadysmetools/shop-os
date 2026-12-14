import { describe, expect, it } from "vitest";

import type { ContactInput, ContactRepository } from "./contact-repository";

// The rules EVERY ContactRepository must follow. The fake runs them in the
// unit tests (pnpm test), the Supabase one against the local database
// (pnpm test:db). If both pass, tests that use the fake can be trusted.

export type ContractSetup = {
  repo: ContactRepository; // acts as an owner of shopId
  shopId: string;
  otherShop: { repo: ContactRepository; shopId: string };
};

let next = 20_000_000;
/** The last 10 digits of a new mobile number: put 0 or +20 in front. */
export const newMobile = () => `10${next++}`;

export const contactInput = (
  extra: Partial<ContactInput> = {},
): ContactInput => ({
  type: "customer",
  name: "الأسطى محمود",
  phone: `0${newMobile()}`,
  email: null,
  address: null,
  taxId: null,
  creditLimit: null,
  ...extra,
});

export function contactRepositoryContract(
  name: string,
  setup: () => ContractSetup,
) {
  async function add(extra: Partial<ContactInput> = {}) {
    const { repo, shopId } = setup();
    const made = await repo.create(shopId, contactInput(extra));
    if (!made.ok) throw new Error(made.error);
    return made.contact;
  }

  describe(`${name}: ContactRepository rules`, () => {
    it("create, then get returns the same contact, active, phone in +20 format", async () => {
      const { repo, shopId } = setup();
      const mobile = newMobile();
      const fields = {
        type: "both",
        name: "Delta Parts",
        email: "delta@example.com",
        address: "Cairo, Ramses",
        taxId: "123-456-789",
        creditLimit: 500000,
      } as const;
      const contact = await add({ ...fields, phone: `0${mobile}` });
      expect(contact).toMatchObject({
        ...fields,
        shopId,
        phone: `+20${mobile}`,
        isActive: true,
      });
      expect(await repo.get(shopId, contact.id)).toEqual(contact);
    });

    it("the same phone in one shop is refused, however it's typed, archived too", async () => {
      const { repo, shopId, otherShop } = setup();
      const mobile = newMobile();
      const first = await add({ phone: `0${mobile}` });
      const taken = { ok: false, error: "phoneTaken" };
      for (const phone of [`0${mobile}`, `+20 ${mobile}`, `0020${mobile}`])
        expect(await repo.create(shopId, contactInput({ phone }))).toEqual(
          taken,
        );

      const second = await add();
      expect(
        await repo.update(shopId, second.id, { phone: `+20${mobile}` }),
      ).toEqual(taken);

      await repo.archive(shopId, first.id);
      expect(
        await repo.create(shopId, contactInput({ phone: mobile })),
      ).toEqual(taken);

      // Another shop may know the same person.
      const theirs = await otherShop.repo.create(
        otherShop.shopId,
        contactInput({ phone: `0${mobile}` }),
      );
      expect(theirs.ok).toBe(true);
    });

    it("something that isn't a phone is refused, on create and update", async () => {
      const { repo, shopId } = setup();
      const contact = await add();
      const invalid = { ok: false, error: "phoneInvalid" };
      for (const phone of ["", "0100", "call him"]) {
        expect(await repo.create(shopId, contactInput({ phone }))).toEqual(
          invalid,
        );
        expect(await repo.update(shopId, contact.id, { phone })).toEqual(
          invalid,
        );
      }
      expect(await repo.get(shopId, contact.id)).toEqual(contact);
    });

    it("update changes only what is given; null clears; its own phone is fine", async () => {
      const { repo, shopId } = setup();
      const contact = await add({ address: "Giza", creditLimit: 1000 });
      const updated = await repo.update(shopId, contact.id, {
        name: "Mahmoud Ali",
        type: undefined,
        phone: contact.phone,
        creditLimit: null,
      });
      expect(updated).toEqual({
        ok: true,
        contact: { ...contact, name: "Mahmoud Ali", creditLimit: null },
      });
      expect(await repo.update(shopId, contact.id, {})).toEqual(updated);
    });

    it("archive hides the contact from the list, get still finds it", async () => {
      const { repo, shopId } = setup();
      const { id } = await add();
      const archived = await repo.archive(shopId, id);
      expect(archived.ok && archived.contact.isActive).toBe(false);

      const ids = async (includeArchived: boolean) =>
        (await repo.list(shopId, { includeArchived })).map((c) => c.id);
      expect(await ids(false)).not.toContain(id);
      expect(await ids(true)).toContain(id);
      expect((await repo.get(shopId, id))?.isActive).toBe(false);
    });

    it("restore brings an archived contact back to the list", async () => {
      const { repo, shopId } = setup();
      const contact = await add();
      await repo.archive(shopId, contact.id);
      expect(await repo.restore(shopId, contact.id)).toEqual({
        ok: true,
        contact,
      });
      expect((await repo.list(shopId)).map((c) => c.id)).toContain(contact.id);
    });

    it("the list shows the newest contact first", async () => {
      const { repo, shopId } = setup();
      const first = await add();
      const second = await add();
      const ids = (await repo.list(shopId)).map((c) => c.id);
      expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
    });

    describe("search: one page of a tab (T-CON-2)", () => {
      const everything = { type: null, page: 1, pageSize: 1000 } as const;

      it("Customers and Suppliers each show their own type, and 'both' in each", async () => {
        const { repo, shopId } = setup();
        const customer = await add({ type: "customer" });
        const supplier = await add({ type: "supplier" });
        const both = await add({ type: "both" });
        const mine = [customer.id, supplier.id, both.id];
        const shown = async (type: "customer" | "supplier" | null) =>
          (await repo.search(shopId, { ...everything, type })).items
            .map((c) => c.id)
            .filter((id) => mine.includes(id));

        expect(await shown("customer")).toEqual([both.id, customer.id]);
        expect(await shown("supplier")).toEqual([both.id, supplier.id]);
        expect(await shown(null)).toEqual([both.id, supplier.id, customer.id]);
      });

      it("pages, newest first, with the full total, also past the last page", async () => {
        const { repo, shopId } = setup();
        const before = (await repo.search(shopId, everything)).total;
        const first = await add();
        const second = await add();
        const third = await add();
        const ids = async (page: number) => {
          const found = await repo.search(shopId, {
            type: null,
            page,
            pageSize: 2,
          });
          expect(found.total).toBe(before + 3);
          return found.items.map((c) => c.id);
        };
        expect(await ids(1)).toEqual([third.id, second.id]);
        expect((await ids(2))[0]).toBe(first.id);
        expect(await ids(9999)).toEqual([]);
      });

      it("by name or phone, in this tab only, with pages (T-CON-3)", async () => {
        const { repo, shopId, otherShop } = setup();
        const word = `كلمة${newMobile()}`;
        const mobile = newMobile();
        const customer = await add({
          name: `أحمد ${word}`,
          phone: `0${mobile}`,
        });
        const supplier = await add({ name: `منى ${word}`, type: "supplier" });
        const gone = await add({ name: `Gone ${word}` });
        await repo.archive(shopId, gone.id);
        await otherShop.repo.create(
          otherShop.shopId,
          contactInput({ name: `Other ${word}` }),
        );
        const found = async (query: string, more = {}) => {
          const { items, total } = await repo.search(shopId, {
            ...everything,
            query,
            ...more,
          });
          return [total, ...items.map((c) => c.id)];
        };

        const typed = word.replace("ة", "ه");
        expect(await found(typed)).toEqual([2, supplier.id, customer.id]);
        expect(await found(typed, { type: "customer" })).toEqual([
          1,
          customer.id,
        ]);
        expect(await found(typed, { page: 2, pageSize: 1 })).toEqual([
          2,
          customer.id,
        ]);
        expect(await found(typed, { page: 9, pageSize: 1 })).toEqual([2]);
        expect(await found(`احمد ${typed}`)).toEqual([1, customer.id]);
        expect(await found(`0${mobile}`)).toEqual([1, customer.id]);
        expect(await found(`+20 ${mobile}`)).toEqual([1, customer.id]);
        // Plain text, not wildcards.
        for (const query of ["%%%", "___", "\\", "*,()"])
          expect(await found(query)).toEqual([0]);
      });

      it("leaves out archived contacts and other shops' contacts", async () => {
        const { repo, shopId, otherShop } = setup();
        const gone = await add();
        await repo.archive(shopId, gone.id);
        const theirs = await otherShop.repo.create(
          otherShop.shopId,
          contactInput(),
        );
        if (!theirs.ok) throw new Error(theirs.error);
        const ids = (await repo.search(shopId, everything)).items.map(
          (c) => c.id,
        );
        expect(ids).not.toContain(gone.id);
        expect(ids).not.toContain(theirs.contact.id);
      });
    });

    it("another shop's contact is invisible and can't be changed", async () => {
      const { repo, shopId, otherShop } = setup();
      const theirs = await otherShop.repo.create(
        otherShop.shopId,
        contactInput(),
      );
      if (!theirs.ok) throw new Error(theirs.error);
      const { id } = theirs.contact;
      const notFound = { ok: false, error: "notFound" };

      expect(await repo.get(shopId, id)).toBeNull();
      expect((await repo.list(shopId)).map((c) => c.id)).not.toContain(id);
      // Asking with the other shop's id doesn't help either.
      if (repo !== otherShop.repo)
        expect(await repo.get(otherShop.shopId, id)).toBeNull();
      expect(await repo.update(shopId, id, { name: "Hacked" })).toEqual(
        notFound,
      );
      expect(await repo.update(shopId, id, {})).toEqual(notFound);
      expect(await repo.archive(shopId, id)).toEqual(notFound);
      expect(await repo.restore(shopId, id)).toEqual(notFound);
      expect(await otherShop.repo.get(otherShop.shopId, id)).toEqual(
        theirs.contact,
      );
    });

    it("an id that isn't a valid id is simply not found", async () => {
      const { repo, shopId } = setup();
      const notFound = { ok: false, error: "notFound" };
      expect(await repo.get(shopId, "not-a-uuid")).toBeNull();
      expect(await repo.update(shopId, "not-a-uuid", { name: "x" })).toEqual(
        notFound,
      );
      expect(await repo.archive(shopId, "not-a-uuid")).toEqual(notFound);
    });

    it("changing a returned contact doesn't change the stored one", async () => {
      const { repo, shopId } = setup();
      const contact = await add({ name: "Keep" });
      contact.name = "Changed";
      for (const c of await repo.list(shopId)) c.name = "Changed";
      expect((await repo.get(shopId, contact.id))?.name).toBe("Keep");
    });
  });
}
