import { describe, expect, it } from "vitest";

import type {
  ContactLedgerRepository,
  LedgerEntryType,
} from "./contact-ledger-repository";

// The rules EVERY ContactLedgerRepository must follow: the fake (pnpm test)
// and the real database (pnpm test:db) run these same tests.

export type LedgerContractSetup = {
  repo: ContactLedgerRepository; // acts as an owner of one shop
  shopId: string; // that shop
  /** Adds a new contact (no entries yet) to that shop; returns its id. */
  newContact(): Promise<string>;
  /** An entry a later ticket will write: an invoice, a payment... */
  addEntry(
    contactId: string,
    type: LedgerEntryType,
    amount: number,
  ): Promise<void>;
  /** A contact of ANOTHER shop that already has entries. */
  otherShopContactId: string;
};

export function contactLedgerContract(
  name: string,
  setup: () => LedgerContractSetup,
) {
  describe(`${name}: ContactLedgerRepository rules`, () => {
    it("a new contact owes nothing and has no statement", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      expect(await repo.balance(shopId, id)).toEqual({
        balance: 0,
        opening: null,
      });
      expect(await repo.statement(shopId, id)).toEqual([]);
    });

    it("the balance is the sum: an invoice of 500, then a payment of 200, leaves 300", async () => {
      const { repo, shopId, newContact, addEntry } = setup();
      const id = await newContact();
      await addEntry(id, "invoice", 50000);
      expect((await repo.balance(shopId, id)).balance).toBe(50000);
      await addEntry(id, "payment", -20000);
      expect((await repo.balance(shopId, id)).balance).toBe(30000);
      const entries = await repo.statement(shopId, id);
      expect(entries.map((e) => [e.type, e.amount])).toEqual([
        ["payment", -20000], // newest first
        ["invoice", 50000],
      ]);
    });

    it("opening balance: plus = they owe us, minus = we owe them", async () => {
      const { repo, shopId, newContact } = setup();
      const customer = await newContact();
      const supplier = await newContact();
      expect(await repo.setOpening(shopId, customer, 320000, null)).toEqual({
        ok: true,
      });
      await repo.setOpening(shopId, supplier, -150000, null);
      expect(await repo.balance(shopId, customer)).toEqual({
        balance: 320000,
        opening: 320000,
      });
      expect(await repo.balance(shopId, supplier)).toEqual({
        balance: -150000,
        opening: -150000,
      });
    });

    it("a wrong opening balance is fixed with a new line, the old one stays", async () => {
      const { repo, shopId, newContact, addEntry } = setup();
      const id = await newContact();
      await repo.setOpening(shopId, id, 3200000, null); // one 0 too many
      await addEntry(id, "payment", -50000);
      await repo.setOpening(shopId, id, 320000, 3200000);
      expect(await repo.balance(shopId, id)).toEqual({
        balance: 270000,
        opening: 320000,
      });
      const openings = (await repo.statement(shopId, id)).filter(
        (e) => e.type === "opening",
      );
      expect(openings.map((e) => e.amount)).toEqual([-2880000, 3200000]);
    });

    it("the same opening balance twice (a double tap) adds one line", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      await repo.setOpening(shopId, id, 1000, null);
      expect(await repo.setOpening(shopId, id, 1000, null)).toEqual({
        ok: true,
      });
      expect(await repo.statement(shopId, id)).toHaveLength(1);
    });

    it("an old page can't undo someone else's fix", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      await repo.setOpening(shopId, id, 3200000, null);
      await repo.setOpening(shopId, id, 320000, 3200000); // the fix
      // A page opened before the fix, and one before anything was set.
      for (const seen of [3200000, null])
        expect(await repo.setOpening(shopId, id, 3200000, seen)).toEqual({
          ok: false,
          error: "openingChanged",
        });
      expect((await repo.balance(shopId, id)).opening).toBe(320000);
    });

    it("refuses half a piastre and absurd amounts", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      for (const amount of [0.5, Number.NaN, 1e12 + 1, -1e12 - 1])
        expect(
          await repo.setOpening(shopId, id, amount, null),
          String(amount),
        ).toEqual({ ok: false, error: "invalidAmount" });
      expect(await repo.statement(shopId, id)).toEqual([]);
    });

    it("another shop's contact: not found, owes nothing, no statement", async () => {
      const { repo, shopId, otherShopContactId } = setup();
      for (const id of [otherShopContactId, crypto.randomUUID()]) {
        expect(await repo.setOpening(shopId, id, 1000, null)).toEqual({
          ok: false,
          error: "notFound",
        });
        expect((await repo.balance(shopId, id)).balance).toBe(0);
        expect(await repo.statement(shopId, id)).toEqual([]);
      }
    });

    it("balances: one query for a whole page, 0 without entries", async () => {
      const { repo, shopId, newContact, otherShopContactId } = setup();
      const a = await newContact();
      const b = await newContact();
      await repo.setOpening(shopId, a, 700, null);
      const got = await repo.balances(shopId, [a, b, otherShopContactId]);
      expect(got.get(a)).toBe(700);
      expect(got.get(b) ?? 0).toBe(0);
      expect(got.get(otherShopContactId) ?? 0).toBe(0);
      expect((await repo.balances(shopId, [])).size).toBe(0);
    });

    it("the statement gives at most `limit` lines, the newest", async () => {
      const { repo, shopId, newContact, addEntry } = setup();
      const id = await newContact();
      for (const amount of [1, 2, 3]) await addEntry(id, "invoice", amount);
      const entries = await repo.statement(shopId, id, 2);
      expect(entries.map((e) => e.amount)).toEqual([3, 2]);
    });
  });
}
