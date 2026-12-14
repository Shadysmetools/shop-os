import { describe, expect, it } from "vitest";

import { proxyRedirect } from "./proxy-route";

// T-ACC-12: where the proxy sends people, early. requireUser() and RLS
// check again later.
const out = { user: null, hasPendingEmail: false };
const waiting = { user: null, hasPendingEmail: true };
const unverified = { user: { verified: false }, hasPendingEmail: false };
const verified = { user: { verified: true }, hasPendingEmail: false };

describe("proxyRedirect", () => {
  it.each([
    // [who, path, where to]
    ["logged out", out, "/app", "/login"],
    ["logged out", out, "/app/products", "/login"],
    ["waiting for a code", waiting, "/app", "/verify-email"],
    ["waiting for a code", waiting, "/app/staff", "/verify-email"],
    ["unverified with a session", unverified, "/app", "/verify-email"],
    ["verified", verified, "/login", "/app"],
    ["verified", verified, "/signup", "/app"],
    ["verified", verified, "/verify-email", "/app"],
  ])("%s on %s -> %s", (_, who, path, to) => {
    expect(proxyRedirect(path, who)).toBe(to);
  });

  // A form's Save (Server Action) does its own check, and Next can't follow
  // a redirect from the proxy there ("The page didn't load").
  it.each([
    ["logged out", out, "/app/contacts/new"],
    ["waiting for a code", waiting, "/app/settings"],
    ["unverified with a session", unverified, "/app/products/new"],
    ["verified (logged in from another tab)", verified, "/login"],
  ])("an action, %s on %s: goes through", (_, who, path) => {
    expect(proxyRedirect(path, { ...who, isAction: true })).toBeNull();
  });

  it.each([
    ["logged out", out, "/login"],
    ["logged out", out, "/signup"],
    ["waiting for a code", waiting, "/verify-email"],
    // Must be able to log in again (that sends a new code), so no loop.
    ["unverified with a session", unverified, "/login"],
    ["unverified with a session", unverified, "/verify-email"],
    ["verified", verified, "/app"],
    ["verified", verified, "/reset-password"],
    ["logged out", out, "/application"],
  ])("%s on %s: stays", (_, who, path) => {
    expect(proxyRedirect(path, who)).toBeNull();
  });
});
