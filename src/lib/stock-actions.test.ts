import { beforeEach, describe, expect, it, vi } from "vitest";

// T-INV-3: the "Adjust stock" Server Action's own checks, without a
// database or Next. Who is logged in, the Supabase client and changeStock
// are replaced.
const membership = vi.hoisted(() => ({
  current: null as null | { role: string; shop: { id: string } },
}));
const changeStock = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(async () => ({})));
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/stock/stock-form", () => ({ changeStock }));
// T-ACC-15: the product must be in the OPEN shop (someone in two shops may
// read both through RLS).
const productInShop = vi.hoisted(() =>
  vi.fn(async () => ({ id: "p" }) as unknown),
);
vi.mock("@/lib/products/supabase-product-repository", () => ({
  SupabaseProductRepository: vi.fn(function () {
    return { get: productInShop };
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
// T-INV-4: the event bus is replaced; we only check what is published.
const publish = vi.hoisted(() => vi.fn(async () => []));
const requestEvents = vi.hoisted(() =>
  vi.fn(async () => ({ publish }) as unknown),
);
vi.mock("@/lib/events/request-events", () => ({ requestEvents }));

const { adjustStockAction } = await import("./stock-actions");

const owner = { role: "owner", shop: { id: "shop-a" } };
const productId = "5a000000-0000-4000-8000-0000000000a1";
const formFor = (id: string) => {
  const data = new FormData();
  data.set("productId", id);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  membership.current = owner;
});

describe("adjustStockAction", () => {
  it.each([
    ["a cashier", { ...owner, role: "cashier" }],
    ["someone with no shop", null],
  ])("refuses %s before touching the database", async (_, who) => {
    membership.current = who;
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      formError: "notAllowed",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(changeStock).not.toHaveBeenCalled();
  });

  it("a product id that isn't a uuid: not found, nothing called", async () => {
    expect(await adjustStockAction({}, formFor("../../etc"))).toEqual({
      formError: "notFound",
    });
    expect(changeStock).not.toHaveBeenCalled();
  });

  it("a product of another of my shops: not found, nothing changed", async () => {
    productInShop.mockResolvedValueOnce(null);
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      formError: "notFound",
    });
    expect(productInShop).toHaveBeenCalledWith("shop-a", productId);
    expect(changeStock).not.toHaveBeenCalled();
  });

  it("saves, refreshes the product page and says so", async () => {
    changeStock.mockResolvedValue({ ok: true });
    const data = formFor(productId);
    expect(await adjustStockAction({}, data)).toEqual({ saved: true });
    expect(changeStock).toHaveBeenCalledWith(
      expect.anything(),
      productId,
      data,
    );
    expect(revalidatePath).toHaveBeenCalledWith(`/app/products/${productId}`);
    expect(publish).toHaveBeenCalledWith("stock.changed", {
      shopId: "shop-a",
      productId,
    });
  });

  it("returns field errors, and a form error for notFound", async () => {
    changeStock.mockResolvedValueOnce({
      ok: false,
      errors: { qty: "belowZero" },
    });
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      errors: { qty: "belowZero" },
    });
    changeStock.mockResolvedValueOnce({
      ok: false,
      errors: { form: "notFound" },
    });
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      formError: "notFound",
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("the event bus can't start: the saved change still says saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    changeStock.mockResolvedValue({ ok: true });
    requestEvents.mockRejectedValueOnce(new Error("no client"));
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      saved: true,
    });
    expect(revalidatePath).toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
  });

  it("an unexpected failure: a general message, logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    changeStock.mockRejectedValue(new Error("database down"));
    expect(await adjustStockAction({}, formFor(productId))).toEqual({
      formError: "generic",
    });
    expect(log).toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
