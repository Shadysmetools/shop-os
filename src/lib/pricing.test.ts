import { describe, expect, it } from "vitest";

import {
  amountPaid,
  averageTicket,
  biggestDiscount,
  percentChange,
  plainMoney,
  sumMoney,
  documentTotal,
  isBelowCost,
  leftToPay,
  lineTotal,
  marginPercent,
  moneyDecimals,
  parseMoney,
  toMoneyInput,
  overCreditLimitBy,
  refundDue,
  returnedValue,
} from "./pricing";

describe("moneyDecimals", () => {
  it("is 2 for EGP and 3 for KWD", () => {
    expect(moneyDecimals("EGP")).toBe(2);
    expect(moneyDecimals("KWD")).toBe(3);
  });
});

describe("parseMoney", () => {
  it.each([
    ["12.50", 1250],
    ["12.5", 1250],
    ["12", 1200],
    ["0", 0],
    ["", 0],
    ["  7.25 ", 725],
    ["12,50", 1250], // comma as the decimal mark
    ["١٢٫٥٠", 1250], // Arabic digits and the Arabic decimal mark
    ["١٢٠", 12000],
    [".5", 50],
  ])("reads %j as %d piastres", (text, piastres) => {
    expect(parseMoney(text)).toBe(piastres);
  });

  it.each(["-1", "1.234", "abc", "1.2.3", "12 50", "1e3", "١٢.٥.٠"])(
    "refuses %j",
    (text) => {
      expect(parseMoney(text)).toBeNull();
    },
  );

  it("refuses amounts too big for the database", () => {
    expect(parseMoney("100000000000000000")).toBeNull();
  });

  it("refuses a comma followed by 3 digits: a thousands separator, not decimals", () => {
    expect(parseMoney("1,000")).toBeNull();
    expect(parseMoney("1,500", 3)).toBeNull(); // not 1.500 KWD
    expect(parseMoney("1,5", 3)).toBe(1500);
  });

  it("allows 3 decimals for 3-decimal currencies", () => {
    expect(parseMoney("1.234", 3)).toBe(1234);
    expect(parseMoney("1.5", 3)).toBe(1500);
  });
});

describe("toMoneyInput", () => {
  it("turns piastres back into what the owner typed", () => {
    expect(toMoneyInput(1250)).toBe("12.50");
    expect(toMoneyInput(0)).toBe("0.00");
    expect(toMoneyInput(5)).toBe("0.05");
    expect(toMoneyInput(1234, 3)).toBe("1.234");
  });

  it("refuses negative or non-whole amounts (they can't be stored)", () => {
    expect(() => toMoneyInput(-5)).toThrow();
    expect(() => toMoneyInput(1.5)).toThrow();
  });

  it("round-trips with parseMoney", () => {
    for (const n of [0, 1, 99, 1250, 123456789]) {
      expect(parseMoney(toMoneyInput(n))).toBe(n);
    }
  });
});

describe("marginPercent", () => {
  it("is the profit as a share of the price, 1 decimal", () => {
    expect(marginPercent(800, 1000)).toBe(20);
    expect(marginPercent(1000, 1500)).toBe(33.3);
  });

  it("is negative when the price is below cost", () => {
    expect(marginPercent(1200, 1000)).toBe(-20);
  });

  it("is null when there is no price", () => {
    expect(marginPercent(500, 0)).toBeNull();
  });
});

describe("isBelowCost", () => {
  it("is true only when the price is lower than the cost", () => {
    expect(isBelowCost(1000, 999)).toBe(true);
    expect(isBelowCost(1000, 1000)).toBe(false);
    expect(isBelowCost(0, 0)).toBe(false);
  });
});

// T-CON-4 (PRD 03, CON-6). The sale screen (SAL-4) uses it to warn.
describe("overCreditLimitBy", () => {
  it.each([
    ["limit 5,000, owes 4,500, buys 1,000", 450000, 100000, 500000, 50000],
    ["exactly at the limit", 400000, 100000, 500000, 0],
    ["under the limit", 0, 100, 500000, 0],
    ["no limit set", 900000, 100000, null, 0],
    ["limit 0 = no credit", 0, 100, 0, 100],
    ["we owe them 200, they buy 300, limit 0", -20000, 30000, 0, 10000],
    ["already over, buying nothing", 600000, 0, 500000, 100000],
  ])("%s", (_, balance, sale, limit, over) => {
    expect(overCreditLimitBy(balance, sale, limit)).toBe(over);
  });
});

// T-SAL-1.
describe("returns (T-SAL-6)", () => {
  it("a returned item is worth what the customer paid for it", () => {
    // 3 for 150, then 10% off the whole sale: 135 for three, 45 each.
    const line = { qty: 3, lineTotal: 15000 };
    expect(returnedValue([{ ...line, returned: 0 }], 13500)).toBe(0);
    expect(returnedValue([{ ...line, returned: 1 }], 13500)).toBe(4500);
    expect(returnedValue([{ ...line, returned: 3 }], 13500)).toBe(13500);
  });

  it("one after the other, the pieces add up to the total exactly", () => {
    // 3 for 1.00: 33 + 34 + 33 piastres.
    const worth = [0, 1, 2, 3].map((returned) =>
      returnedValue([{ qty: 3, lineTotal: 100, returned }], 100),
    );
    expect(worth).toEqual([0, 33, 67, 100]);
  });

  it("kilos, free items and very big sales", () => {
    expect(
      returnedValue([{ qty: 1.5, lineTotal: 6000, returned: 0.25 }], 6000),
    ).toBe(1000);
    expect(returnedValue([{ qty: 2, lineTotal: 0, returned: 1 }], 0)).toBe(0);
    const big = 999_999_999_999;
    expect(
      returnedValue(
        [{ qty: 999_999_999, lineTotal: big, returned: 999_999_999 }],
        big,
      ),
    ).toBe(big);
  });

  it("first off what they still owe for it, and only the rest is given back", () => {
    const sale = { total: 300, returnedBefore: 0, amount: 100 };
    expect(refundDue({ ...sale, paid: 300 })).toBe(100);
    expect(refundDue({ ...sale, paid: 250 })).toBe(50);
    expect(refundDue({ ...sale, paid: 200 })).toBe(0);
    expect(refundDue({ ...sale, paid: 0 })).toBe(0);
    // 100 went to their account the first time: not given back twice.
    expect(refundDue({ ...sale, returnedBefore: 100, paid: 300 })).toBe(100);
  });

  it("leftToPay: the total, less what came back and what was paid", () => {
    const paid = [{ direction: "in" as const, amount: 100 }];
    const sale = { total: 300, payments: paid, returns: [{ amount: 50 }] };
    expect(leftToPay(sale)).toBe(150);
    expect(leftToPay({ ...sale, returns: [{ amount: 250 }] })).toBe(0);
  });
});

it("amountPaid: money given back counts as not paid (T-SAL-4)", () => {
  expect(amountPaid([])).toBe(0);
  expect(
    amountPaid([
      { direction: "in", amount: 600 },
      { direction: "in", amount: 400 },
      { direction: "out", amount: 600 },
    ]),
  ).toBe(400);
});

describe("lineTotal and documentTotal", () => {
  it.each([
    [1, 15000, 15000],
    [3, 3333, 9999],
    [2.5, 9550, 23875],
    [0.001, 500, 1], // half a piastre goes up
    [0.001, 499, 0],
    [1.005, 100, 101], // exact: 1.005 * 100 is 100.49999999999999 in floats
    [999999999, 1000, 999999999000],
  ])("%d × %d = %d", (qty, price, total) => {
    expect(lineTotal(qty, price)).toBe(total);
  });

  it("the document is the sum of the rounded lines", () => {
    expect(
      documentTotal([
        { qty: 0.5, unitPrice: 1 },
        { qty: 0.5, unitPrice: 1 },
      ]),
    ).toBe(2);
    expect(documentTotal([])).toBe(0);
  });

  // T-SAL-5
  it.each([
    [1, 100000, 25, 75000],
    [3, 3333, 10, 8999], // 8999.1
    [1, 33, 20, 26], // 26.4
    [1, 50, 1, 50], // 49.5 goes up
    [2, 1050, 100, 0],
    [1.5, 4000, 19.99, 4801], // 4800.6
    [999999999, 1000, 0.01, 999899999000],
  ])("%d × %d with %d%% off = %d", (qty, price, pct, total) => {
    expect(lineTotal(qty, price, pct)).toBe(total);
  });

  it("a discount on the whole sale comes off the rounded lines", () => {
    const lines = [
      { qty: 1, unitPrice: 1000, discountPct: 10 },
      { qty: 1, unitPrice: 1005 },
    ];
    expect(documentTotal(lines)).toBe(1905);
    expect(documentTotal(lines, 10)).toBe(1715); // 1714.5 goes up
    expect(documentTotal(lines, 100)).toBe(0);
  });
});

describe("biggestDiscount", () => {
  it("the line that loses the most, with the whole-sale discount in it", () => {
    expect(biggestDiscount([])).toBe(0);
    expect(biggestDiscount([{}, { discountPct: 25 }])).toBe(25);
    expect(biggestDiscount([{ discountPct: 10 }, {}], 10)).toBe(19);
    expect(biggestDiscount([{}], 20)).toBe(20); // exactly, no float error
    expect(biggestDiscount([{ discountPct: 100 }], 50)).toBe(100);
  });
});

// T-REP-2: the dashboard's sales card (PRD 06 REP-1).
describe("averageTicket", () => {
  it("sales / invoices, rounded to the piastre: 600.00 over 3 is 200.00", () => {
    expect(averageTicket(60000, 3)).toBe(20000);
    expect(averageTicket(10000, 3)).toBe(3333);
  });
  it("no invoices: none", () => {
    expect(averageTicket(0, 0)).toBeNull();
    // Only a return today: sales below 0 and no invoice.
    expect(averageTicket(-5000, 0)).toBeNull();
  });
});

describe("percentChange", () => {
  it("from yesterday to today, whole percent", () => {
    expect(percentChange(60000, 50000)).toBe(20);
    expect(percentChange(25000, 50000)).toBe(-50);
    expect(percentChange(10000, 30000)).toBe(-67);
  });
  it("nothing yesterday: no percent (not infinity)", () => {
    expect(percentChange(60000, 0)).toBeNull();
    expect(percentChange(60000, -100)).toBeNull();
  });
});

describe("sumMoney", () => {
  it("adds amounts in piastres; nothing is 0", () => {
    expect(sumMoney([10000, 0, -2500, 333])).toBe(7833);
    expect(sumMoney([])).toBe(0);
  });
});

describe("plainMoney", () => {
  it("a plain number for a spreadsheet, below 0 too", () => {
    expect(plainMoney(60000, 2)).toBe("600.00");
    expect(plainMoney(5, 2)).toBe("0.05");
    expect(plainMoney(-13333, 2)).toBe("-133.33");
    expect(plainMoney(-5, 3)).toBe("-0.005");
    expect(plainMoney(0, 2)).toBe("0.00");
    expect(plainMoney(1500, 0)).toBe("1500");
  });
});
