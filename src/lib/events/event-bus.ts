// T-INV-4: a tiny in-process event bus, the Observer pattern from ADR 0004.
//
//   bus.subscribe("stock.changed", handler)   // a listener signs up
//   await bus.publish("stock.changed", data)  // something happened
//
// The code that publishes never knows who listens, so a new listener (a
// Telegram push in AI-8) is added without touching the stock code.
//
// Listeners run one after the other, in the order they subscribed. One that
// throws is logged and skipped: it never stops the other listeners, and the
// thing that already happened (a saved stock change) stays saved. Anything
// that must not be lost writes a database row (ADR 0004 rule 3).

type Handler<P> = (payload: P) => void | Promise<void>;

export type EventBus<Events extends Record<string, unknown>> = {
  /** Listen to one event. Returns a function that stops listening. */
  subscribe<E extends keyof Events>(
    event: E,
    handler: Handler<Events[E]>,
  ): () => void;
  /** Tell every listener. Resolves with the errors of listeners that failed. */
  publish<E extends keyof Events>(
    event: E,
    payload: Events[E],
  ): Promise<unknown[]>;
};

export function createEventBus<
  Events extends Record<string, unknown>,
>(): EventBus<Events> {
  const listeners = new Map<keyof Events, Handler<never>[]>();

  return {
    subscribe(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler as Handler<never>);
      listeners.set(event, list);
      return () => {
        const current = listeners.get(event) ?? [];
        listeners.set(
          event,
          current.filter((h) => h !== handler),
        );
      };
    },

    async publish(event, payload) {
      const failures: unknown[] = [];
      // A copy: a listener that unsubscribes while running changes nothing here.
      for (const handler of [...(listeners.get(event) ?? [])]) {
        try {
          await (handler as Handler<typeof payload>)(payload);
        } catch (error) {
          console.error(`event "${String(event)}": a listener failed`, error);
          failures.push(error);
        }
      }
      return failures;
    },
  };
}
