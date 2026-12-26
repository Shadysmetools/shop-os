import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SupabaseContactLedgerRepository } from "@/lib/contacts/ledger/supabase-contact-ledger-repository";
import { SupabaseContactRepository } from "@/lib/contacts/supabase-contact-repository";
import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { SupabasePurchaseRepository } from "./supabase-purchase-repository";
import { SupabaseSupplierAccounts } from "./supplier-accounts";

// T-PUR-4: a delivery makes a bill and we owe the supplier; paying them
// brings it down.
//   shop A: Ahmed (owner), Hoda (manager), Karim (cashier)   shop B: Mona
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, mona: TestUser;
let shopA: string, shopB: string, cream: string, flour: string;
let phones = 20000000;

const clientOf = (user: TestUser) =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${user.token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
const accounts = (user = ahmed) => new SupabaseSupplierAccounts(clientOf(user));
const ledger = () => new SupabaseContactLedgerRepository(clientOf(ahmed));
const balance = async (id: string) =>
  (await ledger().balance(shopA, id)).balance;

async function insert(table: string, row: object) {
  const res = await asAdmin("POST", table, row);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}
const contact = (type = "supplier", shopId = shopA) =>
  insert("contacts", {
    shop_id: shopId,
    type,
    name: `Supplier ${run}`,
    phone: `+2010${phones++}`,
  });

/** A sent order of `qty` at 100.00 each. */
async function order(supplierId: string, qty: number, productId = cream) {
  const id = crypto.randomUUID();
  const repo = new SupabasePurchaseRepository(clientOf(ahmed));
  expect(
    await repo.save(shopA, {
      id,
      supplierId,
      expectedDate: null,
      lines: [{ productId, qty, unitCost: 10000 }],
    }),
  ).toEqual({ ok: true });
  expect(await repo.markSent(shopA, id)).toEqual({ ok: true });
  return id;
}
const receive = (
  poId: string,
  qty: number,
  {
    unitCost = 10000,
    productId = cream,
    id = crypto.randomUUID() as string,
    by = ahmed,
  } = {},
) =>
  new SupabasePurchaseRepository(clientOf(by)).receive(shopA, {
    id,
    poId,
    lines: [{ productId, qty, unitCost }],
    note: null,
  });
/** A supplier we owe this much (whole hundreds of EGP), from a delivery. */
async function owedSupplier(hundreds: number) {
  const id = await contact();
  expect(await receive(await order(id, hundreds), hundreds)).toEqual({
    ok: true,
  });
  return id;
}
const pay = (
  supplierId: string,
  amount: number,
  {
    id = crypto.randomUUID() as string,
    method = "cash",
    note = null as string | null,
  } = {},
) =>
  accounts().pay(shopA, {
    id,
    supplierId,
    method: method as "cash",
    amount,
    note,
  });

beforeAll(async () => {
  [ahmed, hoda, karim, mona] = await Promise.all(
    ["Ahmed Samy", "Hoda Adel", "Karim Nabil", "Mona Fathy"].map((name) =>
      createUser(
        `bills-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
        name,
      ),
    ),
  );
  shopA = await insert("shops", { name: `Bills A ${run}` });
  shopB = await insert("shops", { name: `Bills B ${run}` });
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  cream = await insert("products", {
    shop_id: shopA,
    name_en: "Cream",
    unit: "piece",
  });
  flour = await insert("products", {
    shop_id: shopA,
    name_en: "Flour",
    unit: "kg",
  });
});

afterAll(async () => {
  await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, mona].filter(Boolean).map((u) => deleteUser(u.id)),
  );
});

describe("a delivery makes a bill", () => {
  it("the ticket: 3,000 EGP received, we owe 3,000; pay 1,000, we owe 2,000", async () => {
    const id = await contact();
    const po = await order(id, 30);
    expect(await balance(id)).toBe(0); // an order alone owes nothing
    await receive(po, 30);
    expect(await balance(id)).toBe(-300000); // minus = we owe them

    expect(
      await pay(id, 100000, { method: "bank", note: "Transfer 77" }),
    ).toEqual({ ok: true });
    expect(await balance(id)).toBe(-200000);

    expect(await accounts().bills(shopA, id)).toEqual([
      {
        id: expect.any(String),
        number: expect.stringMatching(/^BILL-\d{4}$/),
        total: 300000,
        at: expect.any(String),
        order: { id: po, number: expect.stringMatching(/^PO-\d{4}$/) },
      },
    ]);
    expect(await accounts().payments(shopA, id)).toEqual([
      {
        id: expect.any(String),
        method: "bank",
        amount: 100000,
        note: "Transfer 77",
        at: expect.any(String),
        byName: "Ahmed Samy",
      },
    ]);
    expect(
      (await ledger().statement(shopA, id)).map((e) => [e.type, e.amount]),
    ).toEqual([
      ["supplier_payment", 100000],
      ["bill", -300000],
    ]);
  });

  it("one bill per delivery, at the cost charged then", async () => {
    const id = await contact();
    const po = await order(id, 10);
    await receive(po, 6);
    await receive(po, 4, { unitCost: 11000 });
    const totals = (await accounts().bills(shopA, id)).map((b) => b.total);
    expect(totals).toEqual([44000, 60000]); // newest first
    expect(await balance(id)).toBe(-104000);
  });

  it("rounds each line to the piastre, a half up", async () => {
    const id = await contact();
    const po = await order(id, 5, flour);
    await receive(po, 1.5, { productId: flour, unitCost: 333 }); // 499.5
    expect(await balance(id)).toBe(-500);
  });

  it("the same delivery sent twice makes one bill; a free one makes none", async () => {
    const id = await contact();
    const po = await order(id, 10);
    const receipt = crypto.randomUUID();
    await receive(po, 2, { id: receipt });
    expect(await receive(po, 2, { id: receipt })).toEqual({ ok: true });
    expect(await balance(id)).toBe(-20000);
    expect(await receive(po, 1, { unitCost: 0 })).toEqual({ ok: true });
    expect(await accounts().bills(shopA, id)).toHaveLength(1);
  });

  it("a bill over 10 billion EGP is a mistake: nothing at all is saved", async () => {
    const id = await contact();
    const po = await order(id, 10);
    expect(await receive(po, 10, { unitCost: 1_000_000_000_000 })).toEqual({
      ok: false,
      error: "totalTooBig",
    });
    expect(await balance(id)).toBe(0);
    expect(
      rowsOf(await asAdmin("GET", `goods_receipts?po_id=eq.${po}`)),
    ).toEqual([]);
  });

  it("cancelling the rest of the order keeps what we owe", async () => {
    const id = await contact();
    const po = await order(id, 10);
    await receive(po, 6);
    await new SupabasePurchaseRepository(clientOf(ahmed)).cancel(shopA, po);
    expect(await balance(id)).toBe(-60000);
  });
});

describe("paying a supplier", () => {
  it("the same payment sent twice is saved once; its id can't be reused", async () => {
    const id = await owedSupplier(5);
    const payment = crypto.randomUUID();
    expect(await pay(id, 10000, { id: payment })).toEqual({ ok: true });
    expect(await pay(id, 10000, { id: payment })).toEqual({ ok: true });
    expect(await balance(id)).toBe(-40000);
    expect(await pay(id, 20000, { id: payment })).toEqual({
      ok: false,
      error: "paymentUsed",
    });
    expect(await balance(id)).toBe(-40000);
  });

  it("never more than we owe, also when two people pay at once", async () => {
    const id = await owedSupplier(5);
    expect(await pay(id, 50001)).toEqual({ ok: false, error: "paymentTooBig" });
    const both = await Promise.all([pay(id, 50000), pay(id, 50000)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await balance(id)).toBe(0);
    expect(await pay(id, 1)).toEqual({ ok: false, error: "paymentTooBig" });
  });

  it("refuses 0, minus, an unknown method and a long note", async () => {
    const id = await owedSupplier(5);
    for (const [amount, extra] of [
      [0, {}],
      [-100, {}],
      [100, { method: "account" }],
      [100, { note: "x".repeat(201) }],
    ] as const)
      expect(await pay(id, amount, extra)).toEqual({
        ok: false,
        error: "paymentInvalid",
      });
    expect(await balance(id)).toBe(-50000);
  });

  it("only a supplier of this shop", async () => {
    for (const id of [
      await contact("customer"),
      await contact("supplier", shopB),
      crypto.randomUUID(),
    ])
      expect(await pay(id, 100)).toEqual({
        ok: false,
        error: "supplierNotFound",
      });
  });

  it("a manager may; a cashier and another shop may not", async () => {
    const id = await owedSupplier(5);
    const call = (user: TestUser | null) =>
      asUser(user, "POST", "rpc/pay_supplier", {
        p_shop_id: shopA,
        p_id: crypto.randomUUID(),
        p_supplier_id: id,
        p_method: "cash",
        p_amount: 100,
        p_note: null,
      });
    expect((await call(hoda)).status).toBe(204);
    expect((await call(karim)).status).toBe(403);
    expect((await call(mona)).status).toBe(404);
    expect((await call(null)).status).toBe(401);
    expect(await balance(id)).toBe(-49900);
  });
});

describe("a debt can't be hidden", () => {
  it("someone with bills stays a supplier, whoever tries", async () => {
    const id = await owedSupplier(5);
    const contacts = (user: TestUser) =>
      new SupabaseContactRepository(clientOf(user));
    for (const user of [karim, ahmed])
      expect(
        await contacts(user).update(shopA, id, { type: "customer" }),
      ).toEqual({ ok: false, error: "hasBills" });
    expect(
      await contacts(karim).update(shopA, id, { type: "both" }),
    ).toMatchObject({
      ok: true,
    });
    // The same with no bill yet: an opening debt, or an order on its way.
    const opening = await contact();
    await asAdmin("POST", "contact_ledger", {
      shop_id: shopA,
      contact_id: opening,
      entry_type: "opening",
      amount: -5000,
    });
    const ordered = async (status: string) => {
      const id = await contact();
      const po = await asAdmin("POST", "purchase_orders", {
        shop_id: shopA,
        supplier_id: id,
        status,
        number: `PO-T${crypto.randomUUID().slice(0, 6)}`,
      });
      expect(po.status, JSON.stringify(po.body)).toBe(201);
      return id;
    };
    for (const other of [
      opening,
      await ordered("sent"),
      await ordered("draft"),
    ])
      expect(
        await contacts(karim).update(shopA, other, { type: "customer" }),
      ).toEqual({ ok: false, error: "hasBills" });
    // With nothing bought or owed, a wrong type is just fixed.
    expect(
      await contacts(karim).update(shopA, await contact(), {
        type: "customer",
      }),
    ).toMatchObject({ ok: true });
  });

  it("'Suppliers I owe' has them; not archived, not for a cashier", async () => {
    const id = await owedSupplier(5);
    const owed = async (user: TestUser) =>
      (
        await new SupabaseContactLedgerRepository(clientOf(user)).owed(shopA, {
          page: 1,
          pageSize: 100,
        })
      ).items.map((c) => c.id);
    expect(await owed(hoda)).toContain(id);
    expect(await owed(karim)).toEqual([]);
    await asAdmin("PATCH", `contacts?id=eq.${id}`, { is_active: false });
    expect(await owed(hoda)).not.toContain(id);
    expect(await pay(id, 100)).toEqual({ ok: true }); // still payable
  });
});

describe("the records", () => {
  it("a cashier and another shop see no bills or payments", async () => {
    const id = await owedSupplier(5);
    await pay(id, 100);
    for (const user of [karim, mona]) {
      expect(await accounts(user).bills(shopA, id)).toEqual([]);
      expect(await accounts(user).payments(shopA, id)).toEqual([]);
    }
  });

  it("nobody writes, changes or deletes them directly", async () => {
    const id = await owedSupplier(5);
    await pay(id, 100);
    const payment = {
      id: crypto.randomUUID(),
      shop_id: shopA,
      supplier_id: id,
      method: "cash",
      amount: 1,
    };
    expect(
      (await asUser(ahmed, "POST", "supplier_payments", payment)).status,
    ).toBe(403);
    for (const [table, change] of [
      ["supplier_payments", { amount: 1 }],
      ["supplier_bills", { total: 1 }],
    ] as const) {
      const row = `${table}?supplier_id=eq.${id}`;
      expect((await asUser(ahmed, "PATCH", row, change)).status).toBe(403);
      expect((await asUser(ahmed, "DELETE", row)).status).toBe(403);
      expect((await asAdmin("PATCH", row, change)).status).toBe(400);
      expect((await asAdmin("DELETE", row)).status).toBe(400);
    }
    for (const fn of ["bill_receipt", "keep_goods_receipt"])
      expect((await asUser(ahmed, "POST", `rpc/${fn}`, {})).status).toBe(404);
  });

  it("someone who received and paid can still be deleted; their name stays", async () => {
    const sara = await createUser(`bills-${run}-sara@example.com`, "Sara Ali");
    await asAdmin("POST", "shop_members", {
      shop_id: shopA,
      user_id: sara.id,
      role: "manager",
    });
    const id = await contact();
    const po = await order(id, 5);
    expect(await receive(po, 5, { by: sara })).toEqual({ ok: true });
    expect(
      await accounts(sara).pay(shopA, {
        id: crypto.randomUUID(),
        supplierId: id,
        method: "cash",
        amount: 100,
        note: null,
      }),
    ).toEqual({ ok: true });
    await deleteUser(sara.id);
    expect(
      rowsOf(await asAdmin("GET", `shop_members?user_id=eq.${sara.id}`)),
    ).toEqual([]);
    expect((await accounts().payments(shopA, id))[0].byName).toBe("Sara Ali");
    expect(
      rowsOf(
        await asAdmin(
          "GET",
          `goods_receipts?po_id=eq.${po}&select=created_by,created_by_name`,
        ),
      ),
    ).toEqual([{ created_by: null, created_by_name: "Sara Ali" }]);
  });
});
