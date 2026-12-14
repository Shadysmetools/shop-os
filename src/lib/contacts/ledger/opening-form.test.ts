import { describe, expect, it } from "vitest";

import { FakeContactLedgerRepository } from "./fake-contact-ledger-repository";
import { readOpeningForm, saveOpening } from "./opening-form";

const form = (direction: string | null, amount: string) => {
  const data = new FormData();
  if (direction) data.set("direction", direction);
  data.set("amount", amount);
  return data;
};

describe("readOpeningForm", () => {
  it.each([
    ["theyOwe", "3200", 320000],
    ["theyOwe", "٣٢٠٠٫٥", 320050],
    ["weOwe", "1500", -150000],
    ["weOwe", "0", 0],
    [null, "0", 0], // nothing owed: no direction needed
  ])("%s %s is %s piastres", (direction, typed, amount) => {
    expect(readOpeningForm(form(direction, typed), 2)).toEqual({
      ok: true,
      amount,
      seen: null,
    });
  });

  it.each([
    ["theyOwe", "", { amount: "openingRequired" }], // empty is not 0
    ["theyOwe", "abc", { amount: "openingInvalid" }],
    ["theyOwe", "-5", { amount: "openingInvalid" }], // the choice gives the sign
    ["theyOwe", "10000000001", { amount: "openingInvalid" }], // over 10 billion
    [null, "5", { direction: "directionRequired" }],
    ["nonsense", "5", { direction: "directionRequired" }],
    [null, "", { direction: "directionRequired", amount: "openingRequired" }],
  ])("refuses %s %s", (direction, typed, errors) => {
    expect(readOpeningForm(form(direction, typed), 2)).toEqual({
      ok: false,
      errors,
    });
  });

  it("uses the currency's decimals (KWD has 3)", () => {
    expect(readOpeningForm(form("weOwe", "1.250"), 3)).toEqual({
      ok: true,
      amount: -1250,
      seen: null,
    });
  });
});

describe("the opening balance the page showed", () => {
  it.each([
    ["", null], // never set
    ["0", 0],
    ["-150000", -150000],
    ["nonsense", null], // refused later, if there is one by now
  ])("%s is %s", (before, seen) => {
    const data = form("theyOwe", "5");
    data.set("before", before);
    expect(readOpeningForm(data, 2)).toMatchObject({ ok: true, seen });
  });
});

describe("saveOpening", () => {
  it("someone else changed it meanwhile: says so", async () => {
    const repo = new FakeContactLedgerRepository();
    const id = repo.newContact("shop-a");
    await repo.setOpening("shop-a", id, 500, null);
    expect(
      await saveOpening(repo, "shop-a", id, form("weOwe", "10"), 2),
    ).toEqual({ ok: false, errors: { form: "openingChanged" } });
  });

  it("saves, and says when the contact is not in this shop", async () => {
    const repo = new FakeContactLedgerRepository();
    const id = repo.newContact("shop-a");
    expect(
      await saveOpening(repo, "shop-a", id, form("weOwe", "10"), 2),
    ).toEqual({ ok: true });
    expect((await repo.balance("shop-a", id)).balance).toBe(-1000);
    expect(
      await saveOpening(repo, "shop-b", id, form("weOwe", "10"), 2),
    ).toEqual({ ok: false, errors: { form: "notFound" } });
  });
});
