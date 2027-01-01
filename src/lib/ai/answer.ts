import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaToolResultBlockParam,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";

import { chooseModel } from "./model-choice";
import { PROMPT_VERSION, systemPrompt, type PromptShop } from "./system-prompt";
import { runTool, toolDefinitions, ToolDbError, type ToolDb } from "./tools";

// T-AI-4: answer one owner question with Claude and the read-only tools.
// The loop (the ticket's hint): call the model -> run the tools it asks for
// -> send the results back -> until it answers. At most 3 tool rounds
// (ADR 0003); the 4th request allows no tools, so it must answer.
// Tools get the Telegram user the webhook verified, never a shop from the
// model (T-AI-3). One log line per question with the tokens, by shop
// (the checklist), and never the question or the answer.

export type Question = {
  text: string;
  languageCode?: string;
  /** Verified by the webhook (Telegram's from.id). */
  telegramUserId: string;
  /** From the Telegram link, only for the usage log. */
  shopId: string;
};

export type AskResult =
  | { kind: "answer"; text: string }
  | { kind: "not_linked" }
  | { kind: "cant_help" }
  | { kind: "too_long" }
  | { kind: "failed" };

export type Ask = (question: Question) => Promise<AskResult>;

/** The part of the SDK we use, so tests can script Claude's replies. */
export type ClaudeClient = {
  create(
    params: MessageCreateParamsNonStreaming,
    options?: { signal?: AbortSignal },
  ): Promise<BetaMessage>;
};

const MAX_TOOL_ROUNDS = 3;
// Thinking counts too (adaptive by default on both models): room for it
// and a few lines of answer (review #209). Telegram's limit cuts the text.
const MAX_TOKENS = 4000;
const MAX_QUESTION = 1000; // characters: a question, not a document
const TELEGRAM_LIMIT = 4000; // Telegram allows 4096 characters
// The whole answer, every Claude call together (review #209): inside the
// route's maxDuration (60 s), with time left to send "try again".
const DEADLINE_MS = 45_000;

type ToolUse = Extract<BetaContentBlock, { type: "tool_use" }>;

export function createAsk(deps: {
  claude: () => ClaudeClient;
  db: ToolDb;
  deadlineMs?: number;
}): Ask {
  return async (question) => {
    if (question.text.length > MAX_QUESTION) return { kind: "too_long" };
    const started = Date.now();
    const deadline = AbortSignal.timeout(deps.deadlineMs ?? DEADLINE_MS);
    const choice = chooseModel(question.text);
    const used = {
      requests: 0,
      model: choice.model as string,
      input: 0,
      output: 0,
      cacheRead: 0,
      tools: [] as string[],
    };
    let outcome: AskResult = { kind: "failed" };
    try {
      const [shop] = (await deps.db.call("ai_shop", {
        p_telegram_user_id: question.telegramUserId,
      })) as PromptShop[];
      if (!shop) return (outcome = { kind: "not_linked" });

      const messages: BetaMessageParam[] = [
        { role: "user", content: question.text },
      ];
      for (let round = 0; ; round++) {
        const lastRound = round === MAX_TOOL_ROUNDS;
        used.requests++; // counted before: a call that fails is logged too
        const response = await untilDeadline(deadline, (signal) =>
          deps.claude().create(
            {
              model: choice.model,
              max_tokens: MAX_TOKENS,
              system: systemPrompt(shop, question.languageCode),
              tools: toolDefinitions,
              messages,
              output_config: { effort: choice.effort },
              ...(lastRound ? { tool_choice: { type: "none" as const } } : {}),
              // Sonnet: on a refusal the API retries on a fallback model, in
              // the same call ("default" picks it by the refusal's kind).
              ...(choice.fallbacks
                ? {
                    betas: ["server-side-fallback-2026-07-01"],
                    fallbacks: "default" as const,
                  }
                : {}),
            },
            { signal },
          ),
        );
        used.model = response.model;
        used.input += response.usage.input_tokens;
        used.output += response.usage.output_tokens;
        used.cacheRead += response.usage.cache_read_input_tokens ?? 0;

        if (response.stop_reason === "refusal")
          return (outcome = { kind: "cant_help" });
        if (response.stop_reason === "tool_use" && !lastRound) {
          const calls = response.content.filter(
            (b): b is ToolUse => b.type === "tool_use",
          );
          const results: BetaToolResultBlockParam[] = [];
          for (const call of calls) {
            used.tools.push(call.name);
            const result = await runTool(call.name, call.input, {
              telegramUserId: question.telegramUserId,
              db: deps.db,
            });
            if (!result.ok && result.error === "not_linked")
              return (outcome = { kind: "not_linked" });
            results.push({
              type: "tool_result",
              tool_use_id: call.id,
              content: JSON.stringify(
                result.ok ? result.result : { error: result.error },
              ),
              ...(result.ok ? {} : { is_error: true }),
            });
          }
          // The whole reply goes back unchanged (thinking blocks too), then
          // all results in one message.
          messages.push({ role: "assistant", content: response.content });
          messages.push({ role: "user", content: results });
          continue;
        }
        // Cut off: never send half an answer ("total 4,3") as the answer.
        if (response.stop_reason === "max_tokens")
          throw new Error("max_tokens");
        const text = response.content
          .flatMap((b) => (b.type === "text" ? [b.text] : []))
          .join("\n")
          .trim();
        if (!text) throw new Error(`no text (${response.stop_reason})`);
        // By characters, not UTF-16 units: an emoji is never cut in half.
        return (outcome = {
          kind: "answer",
          text: Array.from(text).slice(0, TELEGRAM_LIMIT).join(""),
        });
      }
    } catch (error) {
      if (error instanceof ToolDbError && error.code === "ai_not_linked")
        return (outcome = { kind: "not_linked" });
      // The kind of error only: never the question.
      console.error("AI answer failed", {
        shop_id: question.shopId,
        error:
          error instanceof Anthropic.APIError
            ? `claude ${error.status ?? "connection"}`
            : error instanceof ToolDbError
              ? error.code
              : error instanceof Error
                ? error.message.slice(0, 100)
                : "unknown",
      });
      return (outcome = { kind: "failed" });
    } finally {
      // Every question that reached Claude, also when a call failed.
      if (used.requests > 0)
        console.info("AI usage", {
          shop_id: question.shopId,
          model: used.model,
          prompt_version: PROMPT_VERSION,
          requests: used.requests,
          tools: used.tools,
          input_tokens: used.input,
          output_tokens: used.output,
          cache_read_input_tokens: used.cacheRead,
          latency_ms: Date.now() - started,
          outcome: outcome.kind,
        });
    }
  };
}

/**
 * One Claude call that gives up at the deadline: the request is cancelled
 * (its signal) and, in case the SDK is sleeping before a retry, the wait
 * ends anyway.
 */
function untilDeadline<T>(
  deadline: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (deadline.aborted) return Promise.reject(new Error("deadline"));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error("deadline"));
    deadline.addEventListener("abort", stop, { once: true });
    run(deadline)
      .then(resolve, reject)
      .finally(() => deadline.removeEventListener("abort", stop));
  });
}

/** The real Claude: ANTHROPIC_API_KEY (server only). */
export function anthropicClient(): () => ClaudeClient {
  let client: Anthropic | undefined;
  return () => {
    // Each call gives up at 25 s; the 45 s deadline above holds them all.
    client ??= new Anthropic({ timeout: 25_000, maxRetries: 1 });
    return {
      create: (params, options) =>
        client!.beta.messages.create(params, options),
    };
  };
}
