import { describe, expect, it } from "vitest";

import type { StockAlertRepository } from "./stock-alert-repository";

// The rules EVERY StockAlertRepository must follow: the fake (pnpm test) and
// the real database (pnpm test:db) run these same tests (T-INV-4).

export type StockAlertContractSetup = {
  repo: StockAlertRepository; // a member of one shop
  shopId: string;
  /** A new product of that shop with this min stock and on hand 0. */
  newProduct(minStock: number): Promise<string>;
  /** Add a movement (like a sale or purchase): +qty or -qty. */
  move(productId: string, qty: number): Promise<void>;
  setMinStock(productId: string, minStock: number): Promise<void>;
  /** Archive the product (is_active = false). */
  archive(productId: string): Promise<void>;
  /** A low product of ANOTHER shop. */
  otherShopProductId: string;
};

export function stockAlertRepositoryContract(
  name: string,
  setup: () => StockAlertContractSetup,
) {
  const opened = async (s: StockAlertContractSetup, productId: string) =>
    (await s.repo.listOpen(s.shopId)).filter((a) => a.productId === productId);

  describe(`${name}: StockAlertRepository rules`, () => {
    it("min 5, on hand 6, sell 2: one alert (level 4, min 5)", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 6);
      expect(await s.repo.sync(id)).toBe("unchanged");
      await s.move(id, -2);
      expect(await s.repo.sync(id)).toBe("opened");
      const [alert] = await opened(s, id);
      expect(alert).toMatchObject({ productId: id, level: 4, minStock: 5 });
      expect(alert.createdAt).toBeInstanceOf(Date);
    });

    it("already open: more sales make no duplicate", async () => {
      const s = setup();
      const id = await s.newProduct(5);
      await s.move(id, 3);
      await s.repo.sync(id);
      await s.move(id, -1);
      expect(await s.repo.sync(id)).toBe("unchanged");
      expect(await opened(s, id)).toHaveLength(1);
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
