import { beforeEach, describe, expect, it, vi } from "vitest";

// T-INV-2: the Server Action's own checks, without a database or Next.
// Who is logged in, the Supabase client and saveProduct are replaced.
const membership = vi.hoisted(() => ({
  current: null as null | {
    role: string;
    shop: { id: string; currency: string };
  },
}));
const saveProduct = vi.hoisted(() => vi.fn());
const addCategory = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in; login-ended.test.ts has the rest
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/products/product-form", () => ({ saveProduct }));
vi.mock("@/lib/products/category-form", () => ({ addCategory }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// T-INV-4: the event bus is replaced; we only check what is published.
const publish = vi.hoisted(() => vi.fn(async () => []));
const requestEvents = vi.hoisted(() =>
  vi.fn(async () => ({ publish }) as unknown),
);
vi.mock("@/lib/events/request-events", () => ({ requestEvents }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

const { addCategoryAction, saveProductAction } =
  await import("./product-actions");

const owner = { role: "owner", shop: { id: "shop-a", currency: "EGP" } };

beforeEach(() => {
  vi.clearAllMocks();
  membership.current = owner;
});

describe("saveProductAction", () => {
  it.each([
    ["a cashier", { ...owner, role: "cashier" }],
    ["someone with no shop", null],
  ])("refuses %s before touching the database", async (_, who) => {
    membership.current = who;
    expect(await saveProductAction({}, new FormData())).toEqual({
      formError: "notAllowed",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(saveProduct).not.toHaveBeenCalled();
  });

  it("a page opened for another shop (switched in another tab): refused", async () => {
    const data = new FormData();
    data.set("shopId", "shop-b");
    expect(await saveProductAction({}, data)).toEqual({
      formError: "shopChanged",
    });
    expect(saveProduct).not.toHaveBeenCalled();
  });

  it("passes the shop, the currency's decimals and the hidden id", async () => {
    saveProduct.mockResolvedValue({ ok: true, product: { id: "p-1" } });
    const data = new FormData();
    data.set("id", "p-1");
    await expect(saveProductAction({}, data)).rejects.toThrow("NEXT_REDIRECT");
    expect(saveProduct).toHaveBeenCalledWith(
      expect.anything(),
      "shop-a",
      data,
      2,
      "p-1",
    );
    // T-INV-4: min stock may have changed, so the low-stock check reruns.
    expect(publish).toHaveBeenCalledWith("product.saved", {
      shopId: "shop-a",
      productId: "p-1",
    });
  });

  it("returns field errors, and a form error for notFound", async () => {
    saveProduct.mockResolvedValueOnce({
      ok: false,
      errors: { sku: "skuTaken" },
    });
    expect(await saveProductAction({}, new FormData())).toEqual({
      errors: { sku: "skuTaken" },
    });
    saveProduct.mockResolvedValueOnce({
      ok: false,
      errors: { form: "notFound" },
    });
    expect(await saveProductAction({}, new FormData())).toEqual({
      formError: "notFound",
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("the event bus can't start: the saved product still redirects", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    saveProduct.mockResolvedValue({ ok: true, product: { id: "p-1" } });
    requestEvents.mockRejectedValueOnce(new Error("no client"));
    await expect(saveProductAction({}, new FormData())).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(log).toHaveBeenCalled();
  });

  it("an unexpected error is logged and shown as a general message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const problem = new Error("database is down");
    saveProduct.mockRejectedValue(problem);
    expect(await saveProductAction({}, new FormData())).toEqual({
      formError: "generic",
    });
    expect(log).toHaveBeenCalledWith("saveProductAction failed", problem);
  });
});

describe("addCategoryAction", () => {
  it.each([
    ["a cashier", { ...owner, role: "cashier" }],
    ["someone with no shop", null],
  ])("refuses %s before touching the database", async (_, who) => {
    membership.current = who;
    expect(await addCategoryAction({}, new FormData())).toEqual({
      formError: "notAllowed",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(addCategory).not.toHaveBeenCalled();
  });

  it("a page opened for another shop: refused", async () => {
    const data = new FormData();
    data.set("shopId", "shop-b");
    expect(await addCategoryAction({}, data)).toEqual({
      formError: "shopChanged",
    });
    expect(addCategory).not.toHaveBeenCalled();
  });

  it("adds to the user's shop and says which name was added", async () => {
    addCategory.mockResolvedValue({
      ok: true,
      category: { id: "c1", shopId: "shop-a", name: "Chargers" },
    });
    const data = new FormData();
    expect(await addCategoryAction({}, data)).toEqual({ added: "Chargers" });
    expect(addCategory).toHaveBeenCalledWith(expect.anything(), "shop-a", data);
  });

  it("returns field errors", async () => {
    addCategory.mockResolvedValue({
      ok: false,
      errors: { name: "categoryNameTaken" },
    });
    expect(await addCategoryAction({}, new FormData())).toEqual({
      errors: { name: "categoryNameTaken" },
    });
  });

  it("an unexpected error is logged and shown as a general message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const problem = new Error("database is down");
    addCategory.mockRejectedValue(problem);
    expect(await addCategoryAction({}, new FormData())).toEqual({
      formError: "generic",
    });
    expect(log).toHaveBeenCalledWith("addCategoryAction failed", problem);
  });
});
