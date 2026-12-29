import {
  createClient as createPlainClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

// T-AI-2: the bot's side of linking a chat to a shop (migration
// 20270108090000). The webhook has no logged-in user, so it uses the SECRET
// key (CLAUDE.md rule 3: "Telegram webhook" is on the allow list) and only
// ever calls these two database functions. Server code only.

export type LinkResult =
  | { status: "linked"; shopName: string }
  | { status: "invalid" }
  | { status: "blocked" };

/** The shop a Telegram user speaks for (they are its owner right now). */
export type TelegramLink = { shopId: string; userId: string; shopName: string };

export interface TelegramLinks {
  /** `/link <code>`: uses the code up, or counts a wrong try for the chat. */
  link(input: {
    code: string;
    telegramUserId: string;
    chatId: string;
    username?: string;
  }): Promise<LinkResult>;
  /** null = not linked: the bot shows no data. */
  findLink(telegramUserId: string): Promise<TelegramLink | null>;
}

export class SupabaseTelegramLinks implements TelegramLinks {
  constructor(private readonly client: () => SupabaseClient) {}

  async link(input: {
    code: string;
    telegramUserId: string;
    chatId: string;
    username?: string;
  }): Promise<LinkResult> {
    const { data, error } = await this.client().rpc("link_telegram_chat", {
      p_code: input.code,
      p_telegram_user_id: input.telegramUserId,
      p_chat_id: input.chatId,
      p_username: input.username ?? null,
    });
    if (error) throw new Error(`link_telegram_chat failed: ${error.code}`);
    const row = (data as { status: string; shop_name: string | null }[])[0];
    if (row?.status === "linked" && row.shop_name)
      return { status: "linked", shopName: row.shop_name };
    return { status: row?.status === "blocked" ? "blocked" : "invalid" };
  }

  async findLink(telegramUserId: string): Promise<TelegramLink | null> {
    const { data, error } = await this.client().rpc("telegram_link_for", {
      p_telegram_user_id: telegramUserId,
    });
    if (error) throw new Error(`telegram_link_for failed: ${error.code}`);
    const row = (
      data as { shop_id: string; user_id: string; shop_name: string }[]
    )[0];
    return row
      ? { shopId: row.shop_id, userId: row.user_id, shopName: row.shop_name }
      : null;
  }
}

/** The secret-key client, made on first use (a missing key fails the call, not the route). */
export function secretKeyClient(): () => SupabaseClient {
  let client: SupabaseClient | undefined;
  return () => {
    if (client) return client;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key)
      throw new Error("Telegram: SUPABASE_SECRET_KEY is not set");
    client = createPlainClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return client;
  };
}
