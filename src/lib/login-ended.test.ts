import { beforeEach, expect, it, vi } from "vitest";

// A login can end while a form is open (logged out in another tab). Every
// action of a page under /app then sends the person to log in, before it
// reads or saves anything: src/proxy.ts lets actions through and leaves the
// check to them. Every action exported by these files is tried, so a new one
// can't be forgotten; a new FILE of /app actions must be added here.
const requireUser = vi.hoisted(() => vi.fn());
const other = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  requireUser,
  getMyMembership: other,
  getMyMemberships: other,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: other }));
vi.mock("next/headers", () => ({ cookies: other, headers: other }));

type Action = (...args: unknown[]) => Promise<unknown>;
const files: Record<string, Action> = Object.assign(
  {},
  await import("./contact-actions"),
  await import("./import-actions"),
  await import("./invite-actions"),
  await import("./member-actions"),
  await import("./product-actions"),
  await import("./purchase-actions"),
  await import("./sales-actions"),
  await import("./settings-actions"),
  await import("./shop-actions"),
  await import("./stock-actions"),
  await import("./telegram-actions"),
);
// The invite page (/invite) is for people who are not in /app yet.
const notInApp = ["sendFreshLinkAction", "acceptInviteAction"];
// Plain form actions: only the form, no state before it.
const formOnly = ["cancelInviteAction", "chooseShopAction"];
const names = Object.keys(files).filter((name) => !notInApp.includes(name));

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockRejectedValue(new Error("NEXT_REDIRECT /login"));
});

it("finds the actions", () => {
  expect(names.length).toBeGreaterThanOrEqual(17);
});

// An empty form: the login is checked before what was typed.
it.each(names)("%s: goes to log in, reads and saves nothing", async (name) => {
  const form = new FormData();
  const args = formOnly.includes(name) ? [form] : [{}, form];
  await expect(files[name](...args)).rejects.toThrow("/login");
  expect(other).not.toHaveBeenCalled();
});
