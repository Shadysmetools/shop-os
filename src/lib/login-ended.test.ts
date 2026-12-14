import { beforeEach, expect, it, vi } from "vitest";

// A login can end while a form is open (logged out in another tab). Every
// action of a page under /app then sends the person to log in, before it
// reads or saves anything: src/proxy.ts lets actions through and leaves the
// check to them. A new /app action belongs in this list.
const requireUser = vi.hoisted(() => vi.fn());
const other = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  requireUser,
  getMyMembership: other,
  getMyMemberships: other,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: other }));
vi.mock("next/headers", () => ({ cookies: other, headers: other }));

const { saveContactAction } = await import("./contact-actions");
const { previewImportAction, importProductsAction } =
  await import("./import-actions");
const { createInviteAction, resendInviteAction, cancelInviteAction } =
  await import("./invite-actions");
const { changeRoleAction, removeMemberAction } =
  await import("./member-actions");
const { saveProductAction, addCategoryAction } =
  await import("./product-actions");
const { saveSettingsAction } = await import("./settings-actions");
const { chooseShopAction } = await import("./shop-actions");
const { adjustStockAction } = await import("./stock-actions");

const form = new FormData();
form.set("memberId", crypto.randomUUID());
form.set("role", "cashier");

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT /login"));
});

it.each<[string, () => Promise<unknown>]>([
  ["save a contact", () => saveContactAction({}, form)],
  ["preview an import", () => previewImportAction({}, form)],
  ["import products", () => importProductsAction({}, form)],
  ["invite someone", () => createInviteAction({}, form)],
  ["send an invite again", () => resendInviteAction({}, form)],
  ["cancel an invite", () => cancelInviteAction(form)],
  ["change a role", () => changeRoleAction({}, form)],
  ["remove a member", () => removeMemberAction({}, form)],
  ["save a product", () => saveProductAction({}, form)],
  ["add a category", () => addCategoryAction({}, form)],
  ["save settings", () => saveSettingsAction({}, form)],
  ["open another shop", () => chooseShopAction(form)],
  ["adjust stock", () => adjustStockAction({}, form)],
])("%s: goes to log in, reads and saves nothing", async (_, act) => {
  await expect(act()).rejects.toThrow("/login");
  expect(other).not.toHaveBeenCalled();
});
