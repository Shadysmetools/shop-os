import { describe, expect, it } from "vitest";

import { chooseModel } from "./model-choice";

// T-AI-4 (ADR 0003 rule 4): Haiku for everyday questions, Sonnet only for
// long-range reports (a month, a quarter, a year). One place to change it.

describe("chooseModel", () => {
  it("everyday questions: Haiku, low effort, no fallback chain", () => {
    for (const q of [
      "إيه اللي اتباع النهارده؟",
      "what sold today?",
      "who owes me money?",
      "مين عليه فلوس؟",
      "sales this week",
      "is the iPhone cable in stock?",
      // Review #209: look like long-range words, aren't.
      "أشهر منتج عندي إيه؟", // most popular
      "أحسنهم مين؟",
      "الأربعاء بعت بكام؟",
      "عندي أربع كراتين؟",
      "ربع كيلو",
      "كابل مشهور",
      "2 year warranty chargers",
      "sales in the last 7 days",
      "بشكل عام المحل عامل إيه؟", // "in general"
      "12 month warranty cables",
    ])
      expect(chooseModel(q), q).toEqual({
        model: "claude-haiku-5-5",
        effort: "low",
        fallbacks: false,
      });
  });

  it("long-range reports: Sonnet, with the refusal fallback", () => {
    for (const q of [
      "How did this month go compared to last month?",
      "profit for the whole year",
      "sales last quarter",
      "المبيعات الشهر ده عاملة إيه؟",
      "أرباح السنة كلها",
      "مبيعات آخر ٣ شهور",
      // Review #209: were missed.
      "monthly report",
      "sales for the last 2 years",
      "quarterly profit",
      "sales since January",
      "last 90 days",
      "آخر ٩٠ يوم",
      "التقرير السنوي",
      "مبيعات سنتين",
      "العام ده كسبت كام؟",
      "الربع اللي فات",
      "مبيعات ٣ أشهر",
      "وبالشهر اللي فات؟",
      "المبيعات في مارس",
      // Re-review #209.
      "آخر شهرين",
      "الشهرين اللي فاتوا",
      "كسبت كام شهريًا؟",
      "الأرباح سنويا",
      "الأشهر اللي فاتت",
    ])
      expect(chooseModel(q), q).toEqual({
        model: "claude-sonnet-5-5",
        effort: "medium",
        fallbacks: true,
      });
  });
});
