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
    ])
      expect(chooseModel(q), q).toEqual({
        model: "claude-sonnet-5-5",
        effort: "medium",
        fallbacks: true,
      });
  });
});
