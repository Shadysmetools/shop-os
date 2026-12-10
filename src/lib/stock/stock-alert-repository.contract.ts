import { describe, expect, it } from "vitest";

import type { StockAlertRepository } from "./stock-alert-repository";

// The rules EVERY StockAlertRepository must follow: the fake (pnpm test) and
// the real database (pnpm test:db) run these same tests (T-INV-4).

export type StockAlertContractSetup = {
  repo: StockAlertRepository; // a member of one shop
  shopId: string;
  /** A new product of that shop with this min stock and on hand 0. */
  newProduct(minStock: number, nameEn?: string): Promise<string>;
  /** Add a movement (like a sale or purchase): +qty or -qty. */
  move(productId: string, qty: number): Promise<void>;
  setMinStock(productId: string, minStock: number): Promise<void>;
  /** Archive the product (is_active = false). */
  archive(productId: string): Promise<void>;
  /** A low product of ANOTHER shop, and that shop. */
  otherShopProductId: string;
  otherShopId: string;
};

export function stockAlertRepositoryContract(
  name: string,
  setup: () => StockAlertContractSetup,
) {
  const opened = async (s: StockAlertContractSetup, productId: string) =>
    (await s.repo.listOpen(s.shopId)).filter((a) => a.productId === productId);

  describe(`${name}: StockAlertRepository rules`, () => {
    it("min 5, on hand 6, sell 2: one alert (on hand 4, min 5)", async () => {
      const s = setup();
      const id = await s.newProduct(5, "Cable 1m");
      await s.move(id, 6);
      expect(await s.repo.sync(id)).toBe("unchanged");
      await s.move(id, -2);
      expect(await s.repo.sync(id)).toBe("opened");
      const [alert] = await opened(s, id);
      expect(alert).toMatchObject({
        productId: id,
        nameEn: "Cable 1m",
        unit: "piece",
        onHand: 4,
        minStock: 5,
      });
      expect(alert.since).toBeInstanceOf(Date);
    });

    it("already open: more sales make no duplicate", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 3);
      await s.repo.sync(id);
      await s.move(id, -1);
      expect(await s.repo.sync(id)).toBe("unchanged");
      // Still one alert, and the list shows today's stock, not the old one.
      expect(await opened(s, id)).toMatchObject([{ onHand: 2 }]);
    });

    it("an alert nobody closed (a failed listener): hidden while not low", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.repo.sync(id);
      const before = await s.repo.countOpen(s.shopId);
      await s.move(id, 10); // no sync: the alert row is still open
      expect(await opened(s, id)).toEqual([]);
      expect(await s.repo.countOpen(s.shopId)).toBe(before - 1);
      await s.archive(id); // same for an archived product
      await s.move(id, -10);
      expect(await opened(s, id)).toEqual([]);
    });

    it("countOpen: how many products are low now", async () => {
      const s = setup();
      const before = await s.repo.countOpen(s.shopId);
      const id = await s.newProduct(5);
      await s.repo.sync(id);
      expect(await s.repo.countOpen(s.shopId)).toBe(before + 1);
      await s.move(id, 10);
      await s.repo.sync(id);
      expect(await s.repo.countOpen(s.shopId)).toBe(before);
    });

    it("at exactly min stock: low", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 5);
      expect(await s.repo.sync(id)).toBe("opened");
    });

    it("back above min: closed", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 2);
      await s.repo.sync(id);
      await s.move(id, 10);
      expect(await s.repo.sync(id)).toBe("resolved");
      expect(await opened(s, id)).toEqual([]);
    });

    it("min stock 0: never watched", async () => {
      const s = setup();
      const id = await s.newProduct(0);
      expect(await s.repo.sync(id)).toBe("unchanged");
      expect(await opened(s, id)).toEqual([]);
    });

    it("min lowered under on hand: closed", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 3);
      await s.repo.sync(id);
      await s.setMinStock(id, 2);
      expect(await s.repo.sync(id)).toBe("resolved");
    });

    it("archived: not watched, and archiving closes its alert", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      expect(await s.repo.sync(id)).toBe("opened");
      await s.archive(id);
      expect(await s.repo.sync(id)).toBe("resolved");
      expect(await s.repo.sync(id)).toBe("unchanged");
      expect(await opened(s, id)).toEqual([]);
    });

    it("another shop's product: notFound, and it isn't listed", async () => {
      const s = setup();
      expect(await s.repo.sync(s.otherShopProductId)).toBe("notFound");
      expect(await opened(s, s.otherShopProductId)).toEqual([]);
      // Asking for the other shop by its id shows nothing either.
      expect(await s.repo.listOpen(s.otherShopId)).toEqual([]);
      expect(await s.repo.countOpen(s.otherShopId)).toBe(0);
    });

    it("an unknown product: notFound", async () => {
      const s = setup();
      expect(await s.repo.sync(crypto.randomUUID())).toBe("notFound");
    });

    it("oldest first", async () => {
      const s = setup();
      const first = await s.newProduct(5);
      await s.repo.sync(first);
      const second = await s.newProduct(5);
      await s.repo.sync(second);
      const ids = (await s.repo.listOpen(s.shopId)).map((a) => a.productId);
      expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
    });
  });
}
