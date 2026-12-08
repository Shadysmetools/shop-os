import type { AppEventBus } from "@/lib/events/app-events";

import type { StockAlertRepository } from "./stock-alert-repository";

// T-INV-4: the LowStockObserver. When stock moves, or a product's min stock
// is edited, it asks the repository to make that product's alert match
// (open one when low, close it when back above). The stock and product code
// publish the event and never know this listener exists.
export function watchLowStock(
  bus: AppEventBus,
  alerts: StockAlertRepository,
): () => void {
  const sync = async ({ productId }: { productId: string }) => {
    await alerts.sync(productId);
  };
  const stopStock = bus.subscribe("stock.changed", sync);
  const stopProduct = bus.subscribe("product.saved", sync);
  return () => {
    stopStock();
    stopProduct();
  };
}
