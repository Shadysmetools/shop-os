import { readFileSync } from "node:fs";
import path from "node:path";

// T-AI-4: the system prompt is a file, src/lib/ai/prompts/assistant.md
// (checklist: "in its own file, versioned"). Its first line is
// `version: N`: raise N with every change, it's logged with each answer.
// next.config.ts ships the file with the webhook route.

export type PromptShop = {
  name: string;
  currency: string;
  timezone: string;
  today: string;
};

const FILE = path.join(process.cwd(), "src/lib/ai/prompts/assistant.md");
const raw = readFileSync(FILE, "utf8").replace(/\r\n/g, "\n");
const [first, ...rest] = raw.split("\n");

export const PROMPT_VERSION = /^version: (\d+)$/.exec(first)?.[1] ?? "";
if (!PROMPT_VERSION)
  throw new Error("assistant.md: first line must be `version: N`");
const template = rest.join("\n").trim();

/** The prompt for one shop. Shop facts are quoted (JSON) so a name can't add rules. */
export function systemPrompt(
  shop: PromptShop,
  languageCode: string | undefined,
): string {
  const values: Record<string, string> = {
    shop: JSON.stringify(shop.name),
    currency: shop.currency,
    timezone: shop.timezone,
    today: shop.today,
    language: languageCode ?? "unknown",
  };
  return template.replace(
    /\{\{(\w+)\}\}/g,
    (_, key: string) => values[key] ?? "",
  );
}
