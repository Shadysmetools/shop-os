import { describe, expect, it } from "vitest";

import { FakeStockRepository } from "./fake-stock-repository";
import { changeStock, readStockForm, reasonsFor } from "./stock-form";

// T-INV-3: the "Adjust stock" form → StockRepository.

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("readStockForm", () => {
  it.each([
    // reason, direction, typed qty → the signed change
    [
      { reason: "opening", qty: "20" },
      { type: "opening", qty: 20 },
    ],
    [
      { reason: "count", direction: "add", qty: "4" },
      { type: "adjustment", reason: "count", qty: 4 },
    ],
    [
      { reason: "count", direction: "remove", qty: "2,5" },
      { type: "adjustment", reason: "count", qty: -2.5 },
    ],
    // Damaged and lost always take stock out: "3" means -3.
    [
      { reason: "damaged", qty: "3" },
      { type: "adjustment", reason: "damaged", qty: -3 },
    ],
    [
      { reason: "lost", qty: "٣" }, // Arabic digit
      { type: "adjustment", reason: "lost", qty: -3 },
    ],
  ])("%j → %j", (fields, expected) => {
    const result = readStockForm(form({ note: "", ...fields }));
    expect(result).toEqual({
      ok: true,
      change: { note: null, ...expected },
    });
  });

  it("keeps a trimmed note", () => {
    const result = readStockForm(
      form({ reason: "damaged", qty: "1", note: "  Dropped box \n" }),
    );
    expect(result.ok && result.change.note).toBe("Dropped box");
  });

  it.each([
    [{ qty: "3" }, { reason: "reasonRequired" }],
    [{ reason: "nonsense", qty: "3" }, { reason: "reasonRequired" }],
    [{ reason: "count", qty: "3" }, { direction: "directionRequired" }],
    [{ reason: "opening", qty: "" }, { qty: "qtyInvalid" }],
    [{ reason: "opening", qty: "0" }, { qty: "qtyInvalid" }],
    [{ reason: "opening", qty: "-5" }, { qty: "qtyInvalid" }],
    [{ reason: "opening", qty: "1,500" }, { qty: "qtyInvalid" }],
    [{ reason: "opening", qty: "1.2345" }, { qty: "qtyInvalid" }],
    [{ reason: "opening", qty: "abc" }, { qty: "qtyInvalid" }],
    [
      { reason: "opening", qty: "1", note: "x".repeat(201) },
      { note: "noteTooLong" },
    ],
  ])("refuses %j", (fields, errors) => {
    expect(readStockForm(form(fields))).toEqual({ ok: false, errors });
  });
});

describe("changeStock", () => {
  const setup = () => {
    const repo = new FakeStockRepository("shop-a");
    repo.addProduct("p1", "shop-a", "piece");
    return repo;
  };

  it("saves the change", async () => {
    const repo = setup();
    expect(
      await changeStock(repo, "p1", form({ reason: "opening", qty: "20" })),
    ).toEqual({ ok: true });
    expect(await repo.onHand("p1")).toBe(20);
  });

  it("form errors come back without saving", async () => {
    const repo = setup();
    expect(await changeStock(repo, "p1", form({ qty: "2" }))).toEqual({
      ok: false,
      errors: { reason: "reasonRequired" },
    });
    expect(await repo.history("p1")).toEqual([]);
  });

  it.each([
    // what the ledger says → which field shows it
    [{ reason: "damaged", qty: "1" }, { qty: "belowZero" }],
    [{ reason: "opening", qty: "1.5" }, { qty: "wholeUnitsOnly" }],
  ])("%j → %j", async (fields, errors) => {
    expect(await changeStock(setup(), "p1", form(fields))).toEqual({
      ok: false,
      errors,
    });
  });

  it("a second opening shows under the reason", async () => {
    const repo = setup();
    await changeStock(repo, "p1", form({ reason: "opening", qty: "5" }));
    expect(
      await changeStock(repo, "p1", form({ reason: "opening", qty: "5" })),
    ).toEqual({ ok: false, errors: { reason: "openingExists" } });
  });

  it("another shop's product: a message for the whole form", async () => {
    expect(
      await changeStock(setup(), "nope", form({ reason: "opening", qty: "1" })),
    ).toEqual({ ok: false, errors: { form: "notFound" } });
  });
});

describe("direction first, then a reason that fits it (T-UX-4)", () => {
  it.each([
    [
      { direction: "add", reason: "opening", qty: "5" },
      { type: "opening", qty: 5 },
    ],
    [
      { direction: "remove", reason: "damaged", qty: "2" },
      { type: "adjustment", reason: "damaged", qty: -2 },
    ],
    [
      { direction: "remove", reason: "lost", qty: "1" },
      { type: "adjustment", reason: "lost", qty: -1 },
    ],
  ])("%j → %j", (fields, expected) => {
    expect(readStockForm(form({ note: "", ...fields }))).toEqual({
      ok: true,
      change: { note: null, ...expected },
    });
  });

  it.each([
    { direction: "add", reason: "damaged" },
    { direction: "add", reason: "lost" },
    { direction: "remove", reason: "opening" },
  ])("refuses %j: the reason doesn't fit the direction", (fields) => {
    expect(readStockForm(form({ qty: "1", note: "", ...fields }))).toEqual({
      ok: false,
      errors: { reason: "reasonDirection" },
    });
  });

  it("the reasons offered for each direction", () => {
    expect(reasonsFor("add", true)).toEqual(["count"]);
    expect(reasonsFor("add", false)).toEqual(["opening", "count"]);
    expect(reasonsFor("remove", false)).toEqual(["count", "damaged", "lost"]);
  });
});

it("a made-up direction gets the normal message, not zod's text", () => {
  expect(
    readStockForm(
      form({ reason: "count", direction: "up", qty: "1", note: "" }),
    ),
  ).toEqual({ ok: false, errors: { direction: "directionRequired" } });
});
