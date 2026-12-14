import { describe, expect, it } from "vitest";

import type { Unit } from "@/lib/products/product-repository";

import type { StockRepository } from "./stock-repository";

// The rules EVERY StockRepository must follow: the fake (pnpm test) and the
// real database (pnpm test:db) run these same tests.

export type StockContractSetup = {
  repo: StockRepository; // acts as an owner of one shop
  shopId: string; // that shop
  /** Adds a new product (no movements yet) to that shop; returns its id. */
  newProduct(unit: Unit): Promise<string>;
  /** A product of ANOTHER shop that already has stock. */
  otherShopProductId: string;
};

export function stockRepositoryContract(
  name: string,
  setup: () => StockContractSetup,
) {
  describe(`${name}: StockRepository rules`, () => {
    it("a new product has 0 on hand and no history", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      expect(await repo.onHand(id)).toBe(0);
      expect(await repo.history(id)).toEqual([]);
    });

    it("levels: one answer per product of the shop, 0 without movements, none for another shop", async () => {
      const { repo, shopId, newProduct, otherShopProductId } = setup();
      const a = await newProduct("piece");
      const b = await newProduct("piece");
      await repo.change(a, { type: "opening", qty: 7, note: null });
      const got = await repo.levels(shopId, [a, b, otherShopProductId]);
      expect(got.get(a)).toEqual({ onHand: 7, reserved: 0, available: 7 });
      expect(got.get(b)).toEqual({ onHand: 0, reserved: 0, available: 0 });
      expect(got.has(otherShopProductId)).toBe(false);
      expect((await repo.levels(shopId, [])).size).toBe(0);
    });

    it("opening +20 gives on hand 20", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      expect(
        await repo.change(id, { type: "opening", qty: 20, note: null }),
      ).toEqual({ ok: true });
      expect(await repo.onHand(id)).toBe(20);
    });

    it("opening stock only once: later changes are adjustments", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      await repo.change(id, { type: "opening", qty: 20, note: null });
      expect(
        await repo.change(id, { type: "opening", qty: 5, note: null }),
      ).toEqual({ ok: false, error: "openingExists" });
      expect(await repo.onHand(id)).toBe(20);
    });

    it("adjust -3 damaged: on hand 17, history newest first with the reason", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      await repo.change(id, { type: "opening", qty: 20, note: null });
      await repo.change(id, {
        type: "adjustment",
        qty: -3,
        reason: "damaged",
        note: "Dropped box",
      });
      expect(await repo.onHand(id)).toBe(17);
      const history = await repo.history(id);
      expect(history).toHaveLength(2);
      expect(history[0]).toMatchObject({
        type: "adjustment",
        reason: "damaged",
        note: "Dropped box",
        qty: -3,
      });
      expect(history[1]).toMatchObject({
        type: "opening",
        reason: null,
        qty: 20,
      });
      expect(Date.parse(history[0].createdAt)).not.toBeNaN();
      // T-UX-3: the person who did it still has an account.
      expect(history.map((h) => h.userDeleted)).toEqual([false, false]);
    });

    it("never below zero: nothing is written", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      await repo.change(id, { type: "opening", qty: 2, note: null });
      expect(
        await repo.change(id, {
          type: "adjustment",
          qty: -5,
          reason: "lost",
          note: null,
        }),
      ).toEqual({ ok: false, error: "belowZero" });
      expect(await repo.onHand(id)).toBe(2);
      expect(await repo.history(id)).toHaveLength(1);
    });

    it("an adjustment needs a reason", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      expect(
        await repo.change(id, {
          type: "adjustment",
          qty: 4,
          // What a caller that skipped validation would send.
          reason: null as never,
          note: null,
        }),
      ).toEqual({ ok: false, error: "reasonRequired" });
      expect(await repo.onHand(id)).toBe(0);
    });

    it("pieces are whole numbers; kilograms may have decimals", async () => {
      const { repo, newProduct } = setup();
      const piece = await newProduct("piece");
      expect(
        await repo.change(piece, { type: "opening", qty: 2.5, note: null }),
      ).toEqual({ ok: false, error: "wholeUnitsOnly" });
      const kg = await newProduct("kg");
      expect(
        await repo.change(kg, { type: "opening", qty: 2.5, note: null }),
      ).toEqual({ ok: true });
      expect(await repo.onHand(kg)).toBe(2.5);
    });

    it("another shop's product: not found, nothing seen or written", async () => {
      const { repo, otherShopProductId } = setup();
      expect(
        await repo.change(otherShopProductId, {
          type: "adjustment",
          qty: -1,
          reason: "lost",
          note: null,
        }),
      ).toEqual({ ok: false, error: "notFound" });
      expect(await repo.onHand(otherShopProductId)).toBe(0);
      expect(await repo.history(otherShopProductId)).toEqual([]);
    });

    it("an unknown product id: not found", async () => {
      const { repo } = setup();
      expect(
        await repo.change(crypto.randomUUID(), {
          type: "opening",
          qty: 1,
          note: null,
        }),
      ).toEqual({ ok: false, error: "notFound" });
    });

    it("a quantity of 0, or with more than 3 decimals, is refused", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("kg");
      for (const qty of [0, 1.2345, Number.NaN])
        expect(
          await repo.change(id, { type: "opening", qty, note: null }),
        ).toEqual({ ok: false, error: "invalidQty" });
      expect(await repo.history(id)).toEqual([]);
    });

    it("a note longer than 200 characters is refused", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("piece");
      expect(
        await repo.change(id, {
          type: "opening",
          qty: 1,
          note: "x".repeat(201),
        }),
      ).toEqual({ ok: false, error: "noteTooLong" });
      expect(
        await repo.change(id, {
          type: "opening",
          qty: 1,
          note: "x".repeat(200),
        }),
      ).toEqual({ ok: true });
    });

    it("kilogram sums are exact: 0.3 - 0.1 - 0.2 leaves exactly 0", async () => {
      const { repo, newProduct } = setup();
      const id = await newProduct("kg");
      await repo.change(id, { type: "opening", qty: 0.3, note: null });
      await repo.change(id, {
        type: "adjustment",
        qty: -0.1,
        reason: "count",
        note: null,
      });
      expect(
        await repo.change(id, {
          type: "adjustment",
          qty: -0.2,
          reason: "count",
          note: null,
        }),
      ).toEqual({ ok: true });
      expect(await repo.onHand(id)).toBe(0);
    });
  });
}
