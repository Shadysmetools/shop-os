import { describe, expect, it } from "vitest";

import type { SalesRepository } from "./sales-repository";

// The rules EVERY SalesRepository must follow: the fake (pnpm test) and the
// real database (pnpm test:db) run these same tests.

export type NewProduct = {
  price: number; // piastres
  stock?: number;
  unit?: "piece" | "kg";
};

export type SalesContractSetup = {
  repo: SalesRepository; // acts as the owner of one shop
  shopId: string; // that shop
  newContact(name?: string): Promise<string>;
  newProduct(product: NewProduct): Promise<string>;
  setPrice(productId: string, price: number): Promise<void>;
  onHand(productId: string): Promise<number>;
  /** Held for confirmed orders (T-SAL-2). */
  reserved(productId: string): Promise<number>;
  /** Something broke on the shelf: on hand goes down. */
  breakStock(productId: string, qty: number): Promise<void>;
  /** A contact and a product of ANOTHER shop. */
  other: { contactId: string; productId: string };
};

export function salesContract(name: string, setup: () => SalesContractSetup) {
  describe(`${name}: SalesRepository rules`, () => {
    /** A saved quotation; returns its id. */
    async function quote(lines: { productId: string; qty: number }[]) {
      const { repo, shopId, newContact } = setup();
      const id = crypto.randomUUID();
      const contactId = await newContact();
      expect(
        await repo.saveQuotation(shopId, { id, contactId, lines }),
      ).toEqual({ ok: true });
      return id;
    }
    const get = async (id: string) => {
      const { repo, shopId } = setup();
      const document = await repo.get(shopId, id);
      expect(document).not.toBeNull();
      return document!;
    };
    /** Confirms or invoices, and returns the new document's id. */
    async function next(step: "confirm" | "invoice", id: string) {
      const { repo, shopId } = setup();
      const result = await repo[step](shopId, id);
      if (!result.ok) throw new Error(result.error);
      return result.id;
    }

    it("quotation → order → invoice: same lines, new numbers, stock sold", async () => {
      const { newProduct, onHand } = setup();
      const tea = await newProduct({ price: 1050, stock: 10 });
      const rice = await newProduct({ price: 4000, stock: 5, unit: "kg" });
      const quotation = await quote([
        { productId: tea, qty: 3 },
        { productId: rice, qty: 1.5 },
      ]);
      const q = await get(quotation);
      expect(q).toMatchObject({
        type: "quotation",
        status: "draft",
        number: expect.stringMatching(/^Q-\d{4,}$/),
        contactName: "Customer",
        total: 3150 + 6000,
      });
      expect(q.lines).toMatchObject([
        { productId: tea, qty: 3, unitPrice: 1050, lineTotal: 3150 },
        { productId: rice, qty: 1.5, unitPrice: 4000, lineTotal: 6000 },
      ]);

      const order = await next("confirm", quotation);
      const o = await get(order);
      expect(o).toMatchObject({
        type: "order",
        status: "confirmed",
        number: expect.stringMatching(/^SO-\d{4,}$/),
        contactId: q.contactId,
        total: q.total,
      });
      expect(o.lines).toEqual(q.lines);
      expect((await get(quotation)).status).toBe("converted");
      expect(await onHand(tea)).toBe(10); // nothing is delivered yet

      const invoice = await next("invoice", order);
      const i = await get(invoice);
      expect(i).toMatchObject({
        type: "invoice",
        status: "posted",
        number: expect.stringMatching(/^INV-\d{4,}$/),
        total: q.total,
      });
      expect(i.lines).toEqual(q.lines);
      expect(await onHand(tea)).toBe(7);
      expect(await onHand(rice)).toBe(3.5);

      // Each one links to the one before and the one after.
      const middle = await get(order);
      expect(middle.status).toBe("invoiced");
      expect(middle.related.map((d) => d.id).sort()).toEqual(
        [quotation, invoice].sort(),
      );
    });

    it("numbers go up by one per type, with no gaps", async () => {
      const { newProduct } = setup();
      const productId = await newProduct({ price: 100 });
      const number = async () =>
        Number(
          (await get(await quote([{ productId, qty: 1 }]))).number.slice(2),
        );
      const first = await number();
      expect(await number()).toBe(first + 1);
      // A refused one uses no number.
      const { repo, shopId, newContact } = setup();
      const refused = await repo.saveQuotation(shopId, {
        id: crypto.randomUUID(),
        contactId: await newContact(),
        lines: [{ productId: crypto.randomUUID(), qty: 1 }],
      });
      expect(refused).toEqual({ ok: false, error: "productNotFound" });
      expect(await number()).toBe(first + 2);
    });

    it("saving the same quotation twice makes one; its lines can be changed", async () => {
      const { repo, shopId, newProduct, newContact } = setup();
      const tea = await newProduct({ price: 1000 });
      const rice = await newProduct({ price: 2000 });
      const input = {
        id: crypto.randomUUID(),
        contactId: await newContact(),
        lines: [{ productId: tea, qty: 1 }],
      };
      await repo.saveQuotation(shopId, input);
      const first = await get(input.id);
      await repo.saveQuotation(shopId, input);
      expect(await get(input.id)).toEqual(first);

      await repo.saveQuotation(shopId, {
        ...input,
        lines: [
          { productId: rice, qty: 2 },
          { productId: tea, qty: 5 },
        ],
      });
      const edited = await get(input.id);
      expect(edited.number).toBe(first.number);
      expect(edited.lines.map((l) => [l.productId, l.qty])).toEqual([
        [rice, 2],
        [tea, 5],
      ]);
      expect(edited.total).toBe(9000);
      await repo.saveQuotation(shopId, {
        ...input,
        lines: [{ productId: rice, qty: 2 }],
      });
      expect((await get(input.id)).total).toBe(4000);
    });

    it("a product's new price doesn't change what was quoted", async () => {
      const { repo, shopId, newProduct, setPrice } = setup();
      const productId = await newProduct({ price: 1000, stock: 9 });
      const quotation = await quote([{ productId, qty: 1 }]);
      await setPrice(productId, 9999);
      const { contactId } = await get(quotation);
      await repo.saveQuotation(shopId, {
        id: quotation,
        contactId: contactId!,
        lines: [{ productId, qty: 2 }],
      });
      const invoice = await next("invoice", await next("confirm", quotation));
      expect((await get(invoice)).total).toBe(2000);
    });

    it("refuses a jump: quotation → invoice, or the same step twice", async () => {
      const { repo, shopId, newProduct, onHand } = setup();
      const productId = await newProduct({ price: 100, stock: 5 });
      const illegal = { ok: false, error: "illegalMove" };
      const quotation = await quote([{ productId, qty: 1 }]);
      expect(await repo.invoice(shopId, quotation)).toEqual(illegal);
      const order = await next("confirm", quotation);
      expect(await repo.confirm(shopId, quotation)).toEqual(illegal);
      expect(await repo.confirm(shopId, order)).toEqual(illegal);
      expect(await repo.cancel(shopId, quotation)).toEqual(illegal);
      const invoice = await next("invoice", order);
      expect(await repo.invoice(shopId, order)).toEqual(illegal);
      expect(await repo.invoice(shopId, invoice)).toEqual(illegal);
      expect(await repo.cancel(shopId, order)).toEqual(illegal);
      expect(await onHand(productId)).toBe(4); // sold once
    });

    it("only a draft quotation can be edited", async () => {
      const { repo, shopId, newProduct, newContact } = setup();
      const productId = await newProduct({ price: 100, stock: 5 });
      const quotation = await quote([{ productId, qty: 1 }]);
      const order = await next("confirm", quotation);
      const invoice = await next("invoice", order);
      for (const id of [quotation, order, invoice]) {
        const before = await get(id);
        expect(
          await repo.saveQuotation(shopId, {
            id,
            contactId: await newContact(),
            lines: [{ productId, qty: 4 }],
          }),
        ).toEqual({ ok: false, error: "locked" });
        expect(await get(id)).toEqual(before);
      }
    });

    it("confirming holds the stock; another order can't take it", async () => {
      const { repo, shopId, newProduct, onHand, reserved } = setup();
      const plenty = await newProduct({ price: 100, stock: 20 });
      const productId = await newProduct({ price: 100, stock: 10 });
      const first = await quote([{ productId, qty: 4 }]);
      expect(await reserved(productId)).toBe(0); // a quotation holds nothing
      await next("confirm", first);
      expect(await reserved(productId)).toBe(4);
      expect(await onHand(productId)).toBe(10);

      const second = await quote([
        { productId: plenty, qty: 1 },
        { productId, qty: 7 },
      ]);
      expect(await repo.confirm(shopId, second)).toEqual({
        ok: false,
        error: "notEnoughStock",
        productId,
        available: 6,
      });
      // All or nothing: still a draft, and it holds none of its products.
      expect((await get(second)).status).toBe("draft");
      expect(await reserved(plenty)).toBe(0);

      const rest = await quote([{ productId, qty: 6 }]); // exactly what is left
      await next("confirm", rest);
      expect(await reserved(productId)).toBe(10);
    });

    it("cancelling an order, or invoicing it, lets its stock go", async () => {
      const { repo, shopId, newProduct, onHand, reserved } = setup();
      const productId = await newProduct({ price: 100, stock: 5, unit: "kg" });
      const a = await next("confirm", await quote([{ productId, qty: 1.5 }]));
      const b = await next("confirm", await quote([{ productId, qty: 3.5 }]));
      expect(await reserved(productId)).toBe(5);
      expect(await repo.cancel(shopId, a)).toEqual({ ok: true });
      expect(await reserved(productId)).toBe(3.5);

      // Its own order holds these, so they can be invoiced.
      const invoice = await next("invoice", b);
      expect(await reserved(productId)).toBe(0);
      expect(await onHand(productId)).toBe(1.5);

      // The invoice is cancelled: the order is open again, and holds again.
      expect(await repo.cancel(shopId, invoice)).toEqual({ ok: true });
      expect(await onHand(productId)).toBe(5);
      expect(await reserved(productId)).toBe(3.5);
      expect(await repo.cancel(shopId, b)).toEqual({ ok: true });
      expect(await reserved(productId)).toBe(0);
    });

    it("more was promised than there is: 0 available, never less", async () => {
      const { repo, shopId, newProduct, breakStock } = setup();
      const productId = await newProduct({ price: 100, stock: 5 });
      await next("confirm", await quote([{ productId, qty: 5 }]));
      await breakStock(productId, 2);
      expect(
        await repo.confirm(shopId, await quote([{ productId, qty: 1 }])),
      ).toMatchObject({ error: "notEnoughStock", available: 0 });
    });

    it("stock lost after the order: no invoice, nothing moves, and it says how many", async () => {
      const { repo, shopId, newProduct, onHand, reserved, breakStock } =
        setup();
      const plenty = await newProduct({ price: 100, stock: 9 });
      const short = await newProduct({ price: 100, stock: 10 });
      const order = await next(
        "confirm",
        await quote([
          { productId: plenty, qty: 1 },
          { productId: short, qty: 10 },
        ]),
      );
      await breakStock(short, 4);
      expect(await repo.invoice(shopId, order)).toEqual({
        ok: false,
        error: "notEnoughStock",
        productId: short,
        available: 6,
      });
      expect(await onHand(plenty)).toBe(9);
      expect(await reserved(short)).toBe(10); // still promised
      expect((await get(order)).status).toBe("confirmed");
    });

    it("cancelling an invoice puts the stock back; the order can be invoiced again", async () => {
      const { repo, shopId, newProduct, onHand } = setup();
      const productId = await newProduct({ price: 100, stock: 5 });
      const order = await next("confirm", await quote([{ productId, qty: 2 }]));
      const invoice = await next("invoice", order);
      expect(await repo.cancel(shopId, invoice)).toEqual({ ok: true });
      expect(await onHand(productId)).toBe(5);
      expect((await get(invoice)).status).toBe("cancelled");
      expect((await repo.cancel(shopId, invoice)).ok).toBe(false);
      expect(await onHand(productId)).toBe(5);

      const again = await next("invoice", order);
      expect(again).not.toBe(invoice);
      expect(await onHand(productId)).toBe(3);
    });

    // T-SAL-3: the quick sale.
    it("a quick sale is a posted invoice at once, with no customer", async () => {
      const { repo, shopId, newProduct, onHand, reserved } = setup();
      const tea = await newProduct({ price: 1050, stock: 10 });
      const rice = await newProduct({ price: 4000, stock: 5, unit: "kg" });
      const id = crypto.randomUUID();
      const sale = {
        id,
        lines: [
          { productId: rice, qty: 1.5 },
          { productId: tea, qty: 3 },
        ],
        total: 6000 + 3150,
      };
      expect(await repo.quickSale(shopId, sale)).toEqual({ ok: true, id });
      const invoice = await get(id);
      expect(invoice).toMatchObject({
        type: "invoice",
        status: "posted",
        number: expect.stringMatching(/^INV-\d{4,}$/),
        contactId: null,
        contactName: null,
        total: 9150,
        related: [],
      });
      expect(invoice.lines).toMatchObject([
        { productId: rice, qty: 1.5, unitPrice: 4000, lineTotal: 6000 },
        { productId: tea, qty: 3, unitPrice: 1050, lineTotal: 3150 },
      ]);
      expect(await onHand(tea)).toBe(7);
      expect(await onHand(rice)).toBe(3.5);
      expect(await reserved(tea)).toBe(0);

      // No answer came, so it's sent again: still one sale. Also when a price
      // changed meanwhile: the customer already paid the old one.
      await setup().setPrice(tea, 2000);
      expect(await repo.quickSale(shopId, sale)).toEqual({ ok: true, id });
      expect(await get(id)).toEqual(invoice);
      expect(await onHand(tea)).toBe(7);
      // The same id can't become another sale.
      expect(
        await repo.quickSale(shopId, {
          id,
          lines: [{ productId: tea, qty: 1 }],
          total: 2000,
        }),
      ).toEqual({ ok: false, error: "locked" });

      // Cancelled: the stock is back, and there is no order to open again.
      expect(await repo.cancel(shopId, id)).toEqual({ ok: true });
      expect(await onHand(tea)).toBe(10);
      expect(await reserved(tea)).toBe(0);
      // Sent again after that: not sold again, its receipt says "Cancelled".
      expect(await repo.quickSale(shopId, sale)).toEqual({ ok: true, id });
      expect((await get(id)).status).toBe("cancelled");
      expect(await onHand(tea)).toBe(10);
    });

    it("a quick sale can't take what an order holds; all or nothing", async () => {
      const { repo, shopId, newProduct, onHand } = setup();
      const plenty = await newProduct({ price: 100, stock: 9 });
      const productId = await newProduct({ price: 100, stock: 5 });
      await next("confirm", await quote([{ productId, qty: 4 }]));
      const id = crypto.randomUUID();
      const sell = (qty: number) =>
        repo.quickSale(shopId, {
          id,
          lines: [
            { productId: plenty, qty: 1 },
            { productId, qty },
          ],
          total: 100 + qty * 100,
        });
      expect(await sell(2)).toEqual({
        ok: false,
        error: "notEnoughStock",
        productId,
        available: 1,
      });
      expect(await repo.get(shopId, id)).toBeNull();
      expect(await onHand(plenty)).toBe(9);
      // Nothing was saved, so the same id still works.
      expect(await sell(1)).toEqual({ ok: true, id });
      expect(await onHand(productId)).toBe(4);
    });

    it("a price changed since it was scanned: no sale, and the new prices", async () => {
      const { repo, shopId, newProduct, setPrice, onHand } = setup();
      const tea = await newProduct({ price: 1000, stock: 5 });
      const rice = await newProduct({ price: 300, stock: 5 });
      await setPrice(tea, 1200);
      const id = crypto.randomUUID();
      const sell = (total: number) =>
        repo.quickSale(shopId, {
          id,
          lines: [
            { productId: tea, qty: 2 },
            { productId: rice, qty: 1 },
          ],
          total,
        });
      expect(await sell(2300)).toEqual({
        ok: false,
        error: "priceChanged",
        prices: [
          { productId: tea, unitPrice: 1200 },
          { productId: rice, unitPrice: 300 },
        ],
      });
      expect(await onHand(tea)).toBe(5);
      expect(await sell(2700)).toEqual({ ok: true, id });
    });

    it("a quick sale refuses lines that make no sense", async () => {
      const { repo, shopId, newProduct, other } = setup();
      const tea = await newProduct({ price: 100, stock: 5 });
      const sell = (lines: { productId: string; qty: number }[], total = 100) =>
        repo.quickSale(shopId, { id: crypto.randomUUID(), lines, total });
      const refused = (error: string) => ({ ok: false, error });
      const line = { productId: tea, qty: 1 };
      expect(await sell([])).toEqual(refused("invalidLines"));
      expect(await sell([line, line])).toEqual(refused("invalidLines"));
      for (const qty of [0, -1, 0.0001, 1_000_000_000])
        expect(await sell([{ productId: tea, qty }])).toEqual(
          refused("invalidLines"),
        );
      expect(await sell([{ productId: tea, qty: 1.5 }])).toEqual(
        refused("wholeUnits"),
      );
      expect(await sell([{ productId: other.productId, qty: 1 }])).toEqual(
        refused("productNotFound"),
      );
      const gold = await newProduct({ price: 100_000_000_000, stock: 20 });
      expect(await sell([{ productId: gold, qty: 11 }])).toEqual(
        refused("totalTooBig"),
      );
    });

    it("cancels a draft quotation and a confirmed order", async () => {
      const { repo, shopId, newProduct } = setup();
      const productId = await newProduct({ price: 100, stock: 5 });
      const quotation = await quote([{ productId, qty: 1 }]);
      expect(await repo.cancel(shopId, quotation)).toEqual({ ok: true });
      expect((await repo.confirm(shopId, quotation)).ok).toBe(false);
      const order = await next("confirm", await quote([{ productId, qty: 1 }]));
      expect(await repo.cancel(shopId, order)).toEqual({ ok: true });
      expect((await repo.invoice(shopId, order)).ok).toBe(false);
    });

    it("refuses lines that make no sense", async () => {
      const { repo, shopId, newProduct, newContact, other } = setup();
      const tea = await newProduct({ price: 100 });
      const contactId = await newContact();
      const save = (
        lines: { productId: string; qty: number }[],
        contact = contactId,
      ) =>
        repo.saveQuotation(shopId, {
          id: crypto.randomUUID(),
          contactId: contact,
          lines,
        });
      const line = { productId: tea, qty: 1 };
      const refused = (error: string) => ({ ok: false, error });
      expect(await save([])).toEqual(refused("invalidLines"));
      expect(await save([line, line])).toEqual(refused("invalidLines"));
      for (const qty of [0, -1, 0.0001, 1_000_000_000])
        expect(await save([{ productId: tea, qty }])).toEqual(
          refused("invalidLines"),
        );
      expect(await save([{ productId: tea, qty: 1.5 }])).toEqual(
        refused("wholeUnits"),
      );
      expect(await save([{ productId: other.productId, qty: 1 }])).toEqual(
        refused("productNotFound"),
      );
      expect(await save([line], other.contactId)).toEqual(
        refused("contactNotFound"),
      );
      const gold = await newProduct({ price: 100_000_000_000 });
      expect(await save([{ productId: gold, qty: 11 }])).toEqual(
        refused("totalTooBig"),
      );
    });

    it("lists one type, newest first, in pages", async () => {
      const { repo, shopId, newProduct } = setup();
      const productId = await newProduct({ price: 100 });
      const a = await quote([{ productId, qty: 1 }]);
      const b = await quote([{ productId, qty: 2 }]);
      const page = (n: number) =>
        repo.list(shopId, { type: "quotation", page: n, pageSize: 1 });
      const one = await page(1);
      expect(one.items).toMatchObject([
        { id: b, type: "quotation", contactName: "Customer", total: 200 },
      ]);
      expect((await page(2)).items[0].id).toBe(a);
      expect(await page(one.total + 1)).toEqual({
        items: [],
        total: one.total,
      });
    });

    it("an unknown document: not found", async () => {
      const { repo, shopId } = setup();
      const id = crypto.randomUUID();
      expect(await repo.get(shopId, id)).toBeNull();
      for (const step of ["confirm", "invoice", "cancel"] as const)
        expect(await repo[step](shopId, id)).toEqual({
          ok: false,
          error: "notFound",
        });
    });
  });
}
