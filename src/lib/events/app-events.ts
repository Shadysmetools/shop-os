import { createEventBus, type EventBus } from "./event-bus";

// T-INV-4: the events Shop OS publishes, and what each one carries.
// Add an event here first; TypeScript then checks every publish and listener.
export type AppEvents = {
  /** A stock movement was saved (adjust stock now; sales and purchases later). */
  "stock.changed": { shopId: string; productId: string };
  /** A product was added or edited (its min stock may have changed). */
  "product.saved": { shopId: string; productId: string };
};

export type AppEventBus = EventBus<AppEvents>;

export const createAppEvents = (): AppEventBus => createEventBus<AppEvents>();
