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
const createClient = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/lib/auth", () => ({
  getMyMembership: async () => membership.current,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/products/product-form", () => ({ saveProduct }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

const { saveProductAction } = await import("./product-actions");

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

  it("passes the shop, the currency's decimals and the hidden id", async () => {
    saveProduct.mockResolvedValue({ ok: true, product: {} });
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
