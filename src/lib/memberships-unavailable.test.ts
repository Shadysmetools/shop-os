import { beforeEach, describe, expect, it, vi } from "vitest";

// Reading my shops failed (a short outage): every form answers "Something
// went wrong. Try again" and keeps what was typed. It must not say "not
// allowed", crash the page, or touch the database. Next and Supabase are
// replaced.
const createClient = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => {}, // logged in
  getMyMembership: async () => {
    throw new Error("Could not read shop_members");
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/events/request-events", () => ({ requestEvents: vi.fn() }));

const products = await import("./product-actions");
const stock = await import("./stock-actions");
const settings = await import("./settings-actions");
const invites = await import("./invite-actions");
const members = await import("./member-actions");
const imports = await import("./import-actions");

const form = () => {
  const data = new FormData();
  data.set("memberId", "5a000000-0000-4000-8000-0000000000a1");
  data.set("role", "cashier");
  return data;
};

beforeEach(() => vi.clearAllMocks());

describe("my shops can't be read: try again, nothing is saved", () => {
  it.each([
    ["saveProductAction", products.saveProductAction],
    ["addCategoryAction", products.addCategoryAction],
    ["adjustStockAction", stock.adjustStockAction],
    ["saveSettingsAction", settings.saveSettingsAction],
    ["createInviteAction", invites.createInviteAction],
    ["resendInviteAction", invites.resendInviteAction],
    ["changeRoleAction", members.changeRoleAction],
    ["removeMemberAction", members.removeMemberAction],
    ["previewImportAction", imports.previewImportAction],
    ["importProductsAction", imports.importProductsAction],
  ])("%s", async (_, action) => {
    expect(await action({}, form())).toEqual({ formError: "generic" });
    expect(createClient).not.toHaveBeenCalled();
  });
});
