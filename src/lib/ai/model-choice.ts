// T-AI-4 (ADR 0003 rule 4, a Strategy): which Claude model answers. Haiku
// for everyday questions (fast, cheap); Sonnet only for long-range reports
// (a month, a quarter, a year), where reasoning over many rows matters.
// Change the choice here and nowhere else.

export type ModelChoice = {
  model: "claude-haiku-5-5" | "claude-sonnet-5-5";
  effort: "low" | "medium";
  /** Sonnet only: on a refusal the API retries on a fallback model. */
  fallbacks: boolean;
};

// Month, quarter, year, in English and Egyptian Arabic (شهر/شهور/أشهر,
// سنة/سنه, ربع). "This week" stays with Haiku.
const LONG_RANGE =
  /\b(months?|quarters?|years?|annual|yearly)\b|شهر|شهور|أشهر|اشهر|سنة|سنه|السنه|ربع/i;

export function chooseModel(question: string): ModelChoice {
  return LONG_RANGE.test(question)
    ? { model: "claude-sonnet-5-5", effort: "medium", fallbacks: true }
    : { model: "claude-haiku-5-5", effort: "low", fallbacks: false };
}
