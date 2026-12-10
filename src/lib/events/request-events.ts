import { SupabaseStockAlertRepository } from "@/lib/stock/supabase-stock-alert-repository";
import { watchLowStock } from "@/lib/stock/low-stock-observer";
import { createClient } from "@/lib/supabase/server";

import { createAppEvents, type AppEventBus } from "./app-events";

// T-INV-4: the event bus for ONE request, with every listener signed up.
// It uses the logged-in user's own Supabase client, so listeners run with
// the same rights as the person (RLS applies). Server Actions call it after
// a change is saved:
//
//   await (await requestEvents()).publish("stock.changed", { shopId, productId })
//
// A new listener (a Telegram push in AI-8) is one more line here.
export async function requestEvents(): Promise<AppEventBus> {
  const supabase = await createClient();
  const bus = createAppEvents();
  watchLowStock(bus, new SupabaseStockAlertRepository(supabase));
  return bus;
}
