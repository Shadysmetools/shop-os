import { describe, expect, it } from "vitest";

import type { PaymentInput, SalesRepository } from "./sales-repository";

// The rules EVERY SalesRepository must follow: the fake (pnpm test) and the
// real database (pnpm test:db) run these same tests.

export type NewProduct = {
  price: number; // piastres
  stock?: number;
  unit?: "piece" | "kg";
};

export type SalesContractSetup = {
  repo: SalesRepository; // acts as the owner of one shop
  cashier: SalesRepository; // the same shop, as a cashier (T-SAL-5)
  shopId: string; // that shop
  newContact(name?: string): Promise<string>;
  newProduct(product: NewProduct): Promise<string>;
  setPrice(productId: string, price: number): Promise<void>;
  setCost(productId: string, cost: number): Promise<void>;
  onHand(productId: string): Promise<number>;
  /** Held for confirmed orders (T-SAL-2). */
  reserved(productId: string): Promise<number>;
  /** What a contact owes the shop: the sum of their ledger (T-SAL-4). */
  balance(contactId: string): Promise<number>;
  setCreditLimit(contactId: string, limit: number): Promise<void>;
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

    // T-SAL-5: discounts. Over 20% only the owner decides (D1).
    /** A cashier's quotation for 2 × 1,000 with this discount on the line. */
    async function discounted(discountPct: number, stock = 10) {
      const { cashier, shopId, newContact, newProduct } = setup();
      const productId = await newProduct({ price: 1000, stock });
      const id = crypto.randomUUID();
      const contactId = await newContact();
      const lines = [{ productId, qty: 2, discountPct }];
      expect(
        await cashier.saveQuotation(shopId, { id, contactId, lines }),
      ).toEqual({ ok: true });
      return { id, contactId, productId, lines };
    }
    async function pendingOrder(stock = 10) {
      const { cashier, shopId } = setup();
      const quotation = await discounted(25, stock);
      const result = await cashier.confirm(shopId, quotation.id);
      if (!result.ok) throw new Error(result.error);
      return { ...quotation, order: result.id };
    }

    it("discounts on a line and on the whole sale go into every document", async () => {
      const { repo, shopId, newProduct, newContact } = setup();
      const tea = await newProduct({ price: 1005, stock: 10 });
      const rice = await newProduct({ price: 4000, stock: 5, unit: "kg" });
      const id = crypto.randomUUID();
      const input = {
        id,
        contactId: await newContact(),
        lines: [
          { productId: tea, qty: 3, discountPct: 10 },
          { productId: rice, qty: 1.5 },
        ],
        discountPct: 5.5,
      };
      await repo.saveQuotation(shopId, input);
      const q = await get(id);
      expect(q.discountPct).toBe(5.5);
      expect(q.lines).toMatchObject([
        { discountPct: 10, unitPrice: 1005, lineTotal: 2714 }, // 2713.5
        { discountPct: 0, lineTotal: 6000 },
      ]);
      expect(q.total).toBe(8235); // 8234.73
      const invoice = await get(
        await next("invoice", await next("confirm", id)),
      );
      expect(invoice).toMatchObject({ discountPct: 5.5, total: 8235 });
      expect(invoice.lines).toEqual(q.lines);
      expect(invoice.approval).toBeNull();

      // Taken off again.
      const other = crypto.randomUUID();
      await repo.saveQuotation(shopId, { ...input, id: other });
      await repo.saveQuotation(shopId, {
        id: other,
        contactId: input.contactId,
        lines: [{ productId: tea, qty: 3 }],
      });
      expect(await get(other)).toMatchObject({ discountPct: 0, total: 3015 });
    });

    it("refuses a discount that isn't 0 to 100, or has 3 decimals", async () => {
      const { repo, shopId, newProduct, newContact } = setup();
      const productId = await newProduct({ price: 1000, stock: 5 });
      const contactId = await newContact();
      const bad = { ok: false, error: "invalidDiscount" };
      for (const discountPct of [-1, 100.01, 5.123]) {
        const id = crypto.randomUUID();
        const line = [{ productId, qty: 1, discountPct }];
        const whole = { lines: [{ productId, qty: 1 }], discountPct };
        expect(
          await repo.saveQuotation(shopId, { id, contactId, lines: line }),
        ).toEqual(bad);
        expect(
          await repo.saveQuotation(shopId, { id, contactId, ...whole }),
        ).toEqual(bad);
        expect(
          await repo.quickSale(shopId, { id, lines: line, total: 0 }),
        ).toEqual(bad);
        expect(
          await repo.quickSale(shopId, { id, total: 0, ...whole }),
        ).toEqual(bad);
        expect(await repo.get(shopId, id)).toBeNull();
      }
    });

    it("exactly 20%: no approval; 20.01%: the order waits for the owner", async () => {
      const { cashier, repo, shopId, reserved } = setup();
      const fine = await cashier.confirm(shopId, (await discounted(20)).id);
      if (!fine.ok) throw new Error(fine.error);
      expect(await get(fine.id)).toMatchObject({
        status: "confirmed",
        approval: null,
      });

      const { id, productId } = await discounted(20.01);
      const before = await repo.countPendingApprovals(shopId);
      const asked = await cashier.confirm(shopId, id);
      if (!asked.ok) throw new Error(asked.error);
      expect(await get(asked.id)).toMatchObject({
        status: "pending",
        approval: { status: "pending", discountPct: 20.01, decidedAt: null },
      });
      expect(await repo.countPendingApprovals(shopId)).toBe(before + 1);
      // It holds nothing, and can't be invoiced, not by the owner either.
      expect(await reserved(productId)).toBe(0);
      for (const who of [cashier, repo])
        expect(await who.invoice(shopId, asked.id)).toEqual({
          ok: false,
          error: "illegalMove",
        });
    });

    it("the owner approves: the order holds its stock and can be invoiced", async () => {
      const { cashier, repo, shopId, reserved } = setup();
      const { order, productId } = await pendingOrder();
      expect(await cashier.decideDiscount(shopId, order, true)).toEqual({
        ok: false,
        error: "ownerOnly",
      });
      expect(await repo.decideDiscount(shopId, order, true)).toEqual({
        ok: true,
        id: order,
      });
      expect(await reserved(productId)).toBe(2);
      const approved = await get(order);
      expect(approved).toMatchObject({
        status: "confirmed",
        approval: { status: "approved", discountPct: 25 },
      });
      expect(approved.approval!.decidedAt).not.toBeNull();
      expect(approved.approval!.decidedBy).toBeTruthy();
      // Decided is decided.
      for (const approve of [true, false])
        expect(await repo.decideDiscount(shopId, order, approve)).toEqual({
          ok: false,
          error: "illegalMove",
        });
      const invoice = await cashier.invoice(shopId, order);
      if (!invoice.ok) throw new Error(invoice.error);
      expect(await get(invoice.id)).toMatchObject({
        total: 1500,
        approval: { status: "approved" },
      });
    });

    it("the owner says no: the quotation is a draft again, and can be tried again", async () => {
      const { cashier, repo, shopId, reserved } = setup();
      const { id, order, contactId, productId } = await pendingOrder();
      expect((await repo.decideDiscount(shopId, order, false)).ok).toBe(true);
      expect((await get(order)).status).toBe("cancelled");
      expect(await reserved(productId)).toBe(0);
      const draft = await get(id);
      expect(draft).toMatchObject({
        status: "draft",
        approval: { status: "rejected", discountPct: 25 },
      });
      const lines = [{ productId, qty: 2, discountPct: 15 }];
      await cashier.saveQuotation(shopId, { id, contactId, lines });
      const again = await cashier.confirm(shopId, id);
      if (!again.ok) throw new Error(again.error);
      expect(await get(again.id)).toMatchObject({
        status: "confirmed",
        total: 1700,
        approval: null, // the "no" was about the other order
      });
    });

    it("a cashier takes the request back: the quotation is a draft again", async () => {
      const { cashier, repo, shopId } = setup();
      const before = await repo.countPendingApprovals(shopId);
      const { id, order } = await pendingOrder();
      expect(await cashier.cancel(shopId, order)).toEqual({ ok: true });
      expect((await get(order)).status).toBe("cancelled");
      expect(await get(id)).toMatchObject({ status: "draft", approval: null });
      expect(await repo.countPendingApprovals(shopId)).toBe(before);
      expect((await repo.decideDiscount(shopId, order, true)).ok).toBe(false);
    });

    it("approving checks the stock: too little, and it still waits", async () => {
      const { repo, shopId, breakStock } = setup();
      const { order, productId } = await pendingOrder(2);
      await breakStock(productId, 1);
      expect(await repo.decideDiscount(shopId, order, true)).toEqual({
        ok: false,
        error: "notEnoughStock",
        productId,
        available: 1,
      });
      expect((await get(order)).status).toBe("pending");
      expect((await repo.decideDiscount(shopId, order, false)).ok).toBe(true);
    });

    it("the owner's own big discount is approved at once, and logged", async () => {
      const { repo, shopId, newProduct } = setup();
      const order = await next("confirm", (await discounted(25)).id);
      const approved = { status: "approved", discountPct: 25 };
      expect(await get(order)).toMatchObject({
        status: "confirmed",
        approval: approved,
      });
      const productId = await newProduct({ price: 1000, stock: 5 });
      const id = crypto.randomUUID();
      const lines = [{ productId, qty: 1, discountPct: 25 }];
      expect(await repo.quickSale(shopId, { id, lines, total: 750 })).toEqual({
        ok: true,
        id,
      });
      expect(await get(id)).toMatchObject({ approval: approved });
    });

    it("a quick sale over 20% is not for a cashier; at 20% it is", async () => {
      const { cashier, repo, shopId, newProduct, onHand } = setup();
      const productId = await newProduct({ price: 1000, stock: 5 });
      const sale = (
        id: string,
        line: number,
        whole: number,
        total: number,
      ) => ({
        id,
        lines: [{ productId, qty: 1, discountPct: line }],
        discountPct: whole,
        total,
      });
      const id = crypto.randomUUID();
      expect(await cashier.quickSale(shopId, sale(id, 10, 12, 792))).toEqual({
        ok: false,
        error: "needsApproval",
      });
      expect(await repo.get(shopId, id)).toBeNull();
      expect(await onHand(productId)).toBe(5);
      const fine = sale(id, 0, 20, 800);
      expect(await cashier.quickSale(shopId, fine)).toEqual({ ok: true, id });
      expect(await get(id)).toMatchObject({ total: 800, discountPct: 20 });
      // Sent again: saved once. With another discount it's another sale.
      expect(await cashier.quickSale(shopId, fine)).toEqual({ ok: true, id });
      expect(await cashier.quickSale(shopId, sale(id, 20, 0, 800))).toEqual({
        ok: false,
        error: "locked",
      });
      // The total the customer was told must include the discount.
      expect(
        await cashier.quickSale(shopId, sale(crypto.randomUUID(), 10, 0, 1000)),
      ).toMatchObject({ error: "priceChanged" });
    });

    it("the owner's list: who waits, the discount, and what it earns", async () => {
      const { cashier, repo, shopId, setCost } = setup();
      const { order, productId } = await pendingOrder();
      const mine = async () =>
        (await repo.pendingApprovals(shopId)).find((a) => a.orderId === order);
      expect(await mine()).toMatchObject({
        number: expect.stringMatching(/^SO-/),
        contactName: "Customer",
        discountPct: 25,
        subtotal: 2000,
        total: 1500,
        cost: null, // a product without a cost price: we can't say
      });
      await setCost(productId, 600);
      expect(await mine()).toMatchObject({ cost: 1200 });
      expect(await cashier.pendingApprovals(shopId)).toEqual([]);
      await repo.decideDiscount(shopId, order, true);
      expect(await mine()).toBeUndefined();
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

    // T-SAL-4: payments.
    it("split: 600 cash and 400 card are two payments, and nothing is left", async () => {
      const { repo, shopId, newProduct } = setup();
      const productId = await newProduct({ price: 100000, stock: 5 });
      const id = crypto.randomUUID();
      const sale = {
        id,
        lines: [{ productId, qty: 1 }],
        total: 100000,
        payments: [
          { method: "cash", amount: 60000, received: 70000 },
          { method: "card", amount: 40000 },
        ] satisfies PaymentInput[],
      };
      expect(await repo.quickSale(shopId, sale)).toEqual({ ok: true, id });
      const { payments } = await get(id);
      expect(payments).toHaveLength(2);
      expect(payments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            direction: "in",
            method: "cash",
            amount: 60000,
            received: 70000, // the receipt says: change 100
          }),
          expect.objectContaining({ method: "card", received: null }),
        ]),
      );
      // Sent again: still two. With other payments, it's another sale.
      expect(await repo.quickSale(shopId, sale)).toEqual({ ok: true, id });
      expect((await get(id)).payments).toHaveLength(2);
      expect(
        await repo.quickSale(shopId, { ...sale, payments: undefined }),
      ).toEqual({ ok: false, error: "locked" });
    });

    it("no payments named: cash, paid in full", async () => {
      const { repo, shopId, newProduct } = setup();
      const productId = await newProduct({ price: 500, stock: 5 });
      const gift = await newProduct({ price: 0, stock: 5 });
      const sell = async (productId: string, total: number) => {
        const id = crypto.randomUUID();
        const lines = [{ productId, qty: 1 }];
        expect(await repo.quickSale(shopId, { id, lines, total })).toEqual({
          ok: true,
          id,
        });
        return (await get(id)).payments;
      };
      expect(await sell(productId, 500)).toMatchObject([
        { direction: "in", method: "cash", amount: 500, received: null },
      ]);
      expect(await sell(gift, 0)).toEqual([]);
    });

    it("on account: needs a customer, and the rest goes on their balance", async () => {
      const { repo, shopId, newProduct, newContact, balance, other } = setup();
      const productId = await newProduct({ price: 100000, stock: 5 });
      const sale = {
        id: crypto.randomUUID(),
        lines: [{ productId, qty: 1 }],
        total: 100000,
        payments: [{ method: "cash", amount: 60000 }] satisfies PaymentInput[],
      };
      expect(await repo.quickSale(shopId, sale)).toEqual({
        ok: false,
        error: "customerRequired",
      });
      expect(
        await repo.quickSale(shopId, { ...sale, contactId: other.contactId }),
      ).toEqual({ ok: false, error: "contactNotFound" });
      expect(await repo.get(shopId, sale.id)).toBeNull();

      const contactId = await newContact("Mahmoud");
      const sold = await repo.quickSale(shopId, { ...sale, contactId });
      expect(sold).toEqual({ ok: true, id: sale.id });
      expect(await get(sale.id)).toMatchObject({
        contactId,
        contactName: "Mahmoud",
      });
      expect(await balance(contactId)).toBe(40000);
      // Sent again, the balance doesn't move; for someone else, it's refused.
      await repo.quickSale(shopId, { ...sale, contactId });
      expect(await balance(contactId)).toBe(40000);
      expect(
        await repo.quickSale(shopId, {
          ...sale,
          contactId: await newContact(),
        }),
      ).toEqual({ ok: false, error: "locked" });
    });

    it("refuses payments that make no sense", async () => {
      const { repo, shopId, newProduct } = setup();
      const productId = await newProduct({ price: 1000, stock: 5 });
      const pay = (...payments: PaymentInput[]) =>
        repo.quickSale(shopId, {
          id: crypto.randomUUID(),
          lines: [{ productId, qty: 1 }],
          total: 1000,
          payments,
        });
      const refused = (error: string) => ({ ok: false, error });
      for (const amount of [0, -5])
        expect(await pay({ method: "cash", amount })).toEqual(
          refused("invalidPayment"),
        );
      // Less received than taken, or change on a card.
      expect(
        await pay({ method: "cash", amount: 1000, received: 900 }),
      ).toEqual(refused("invalidPayment"));
      expect(
        await pay({ method: "card", amount: 1000, received: 1100 }),
      ).toEqual(refused("invalidPayment"));
      // The same method twice is one payment.
      expect(
        await pay(
          { method: "cash", amount: 500 },
          { method: "cash", amount: 500 },
        ),
      ).toEqual(refused("invalidPayment"));
      expect(
        await pay(
          { method: "cash", amount: 600 },
          { method: "card", amount: 401 },
        ),
      ).toEqual(refused("paymentTooBig"));
    });

    it("an order's invoice goes on the customer's balance; paying takes it off", async () => {
      const { repo, shopId, newProduct, balance } = setup();
      const productId = await newProduct({ price: 100000, stock: 5 });
      const order = await next("confirm", await quote([{ productId, qty: 1 }]));
      const contactId = (await get(order)).contactId!;
      expect(await balance(contactId)).toBe(0);
      const invoiceId = await next("invoice", order);
      expect(await balance(contactId)).toBe(100000);

      const cash = {
        id: crypto.randomUUID(),
        invoiceId,
        method: "cash",
        amount: 60000,
      } as const;
      expect(await repo.addPayment(shopId, cash)).toEqual({ ok: true });
      expect(await repo.addPayment(shopId, cash)).toEqual({ ok: true }); // twice
      expect(await balance(contactId)).toBe(40000);
      const card = {
        ...cash,
        id: crypto.randomUUID(),
        method: "card",
      } as const;
      expect(await repo.addPayment(shopId, card)).toEqual({
        ok: false,
        error: "paymentTooBig",
      });
      expect(await repo.addPayment(shopId, { ...card, amount: 0 })).toEqual({
        ok: false,
        error: "invalidPayment",
      });
      expect(await repo.addPayment(shopId, { ...card, amount: 40000 })).toEqual(
        { ok: true },
      );
      expect(await balance(contactId)).toBe(0);
      expect((await get(invoiceId)).payments).toMatchObject([
        { method: "cash", amount: 60000 },
        { method: "card", amount: 40000 },
      ]);
      // The same id for another payment; and only an invoice is paid.
      expect(await repo.addPayment(shopId, { ...cash, amount: 1 })).toEqual({
        ok: false,
        error: "locked",
      });
      expect(
        await repo.addPayment(shopId, { ...card, invoiceId: order }),
      ).toEqual({ ok: false, error: "illegalMove" });
      expect(
        await repo.addPayment(shopId, {
          ...card,
          invoiceId: crypto.randomUUID(),
        }),
      ).toEqual({ ok: false, error: "notFound" });
    });

    it("cancelling a paid invoice gives the money back, and nothing is owed", async () => {
      const { repo, shopId, newProduct, newContact, balance } = setup();
      const productId = await newProduct({ price: 1000, stock: 5 });
      const contactId = await newContact();
      const id = crypto.randomUUID();
      await repo.quickSale(shopId, {
        id,
        contactId,
        lines: [{ productId, qty: 1 }],
        total: 1000,
        payments: [{ method: "cash", amount: 300, received: 500 }],
      });
      const card = { invoiceId: id, method: "card", amount: 200 } as const;
      await repo.addPayment(shopId, { ...card, id: crypto.randomUUID() });
      const more = { ...card, method: "cash", amount: 100 } as const;
      await repo.addPayment(shopId, { ...more, id: crypto.randomUUID() });
      expect(await balance(contactId)).toBe(400);

      expect(await repo.cancel(shopId, id)).toEqual({ ok: true });
      expect(await balance(contactId)).toBe(0);
      const { payments } = await get(id);
      expect(payments).toHaveLength(5); // the cash goes back in one go
      expect(payments.filter((p) => p.direction === "out")).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ method: "cash", amount: 400 }),
          expect.objectContaining({ method: "card", amount: 200 }),
        ]),
      );
      expect(
        await repo.addPayment(shopId, { ...card, id: crypto.randomUUID() }),
      ).toEqual({ ok: false, error: "illegalMove" });
    });

    it("over the credit limit: stopped, unless the owner says yes (CON-6)", async () => {
      const { repo, shopId, newProduct, setCreditLimit, balance } = setup();
      const productId = await newProduct({ price: 100000, stock: 9 });
      const first = await next("confirm", await quote([{ productId, qty: 4 }]));
      const contactId = (await get(first)).contactId!;
      await setCreditLimit(contactId, 450000);
      await next("invoice", first); // owes 4,000 of 4,500
      const sale = {
        id: crypto.randomUUID(),
        contactId,
        lines: [{ productId, qty: 1 }],
        total: 100000,
      };
      const over = { ok: false, error: "overLimit", over: 50000 };
      expect(await repo.quickSale(shopId, { ...sale, payments: [] })).toEqual(
        over,
      );
      // Paid now: the limit has nothing to say.
      expect(await repo.quickSale(shopId, sale)).toEqual({
        ok: true,
        id: sale.id,
      });
      expect(await balance(contactId)).toBe(400000);

      const quotation = crypto.randomUUID();
      await repo.saveQuotation(shopId, { ...sale, id: quotation });
      const order = await next("confirm", quotation);
      expect(await repo.invoice(shopId, order)).toEqual(over);
      expect((await get(order)).status).toBe("confirmed"); // nothing moved
      const forced = await repo.invoice(shopId, order, { overLimitOk: true });
      expect(forced).toMatchObject({ ok: true });
      expect(await balance(contactId)).toBe(500000);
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
