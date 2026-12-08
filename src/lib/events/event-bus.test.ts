import { describe, expect, it, vi } from "vitest";

import { createEventBus } from "./event-bus";

// T-INV-4: the Observer pattern (ADR 0004). Code that changes stock calls
// publish(); it never knows who listens.

type Events = {
  "stock.changed": { shopId: string; productId: string };
  "other.thing": { n: number };
};
const payload = { shopId: "s1", productId: "p1" };

describe("event bus", () => {
  it("calls every listener of that event, in the order they subscribed", async () => {
    const bus = createEventBus<Events>();
    const calls: string[] = [];
    bus.subscribe("stock.changed", async (p) => {
      calls.push(`first ${p.productId}`);
    });
    bus.subscribe("stock.changed", (p) => {
      calls.push(`second ${p.productId}`);
    });
    bus.subscribe("other.thing", () => {
      calls.push("wrong event");
    });

    await bus.publish("stock.changed", payload);
    expect(calls).toEqual(["first p1", "second p1"]);
  });

  it("no listeners: publishing is fine", async () => {
    const bus = createEventBus<Events>();
    await expect(bus.publish("stock.changed", payload)).resolves.toEqual([]);
  });

  it("unsubscribe stops a listener", async () => {
    const bus = createEventBus<Events>();
    const listener = vi.fn();
    const unsubscribe = bus.subscribe("stock.changed", listener);
    unsubscribe();
    await bus.publish("stock.changed", payload);
    expect(listener).not.toHaveBeenCalled();
  });

  it("a failing listener is logged and doesn't stop the others", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const bus = createEventBus<Events>();
    const after = vi.fn();
    bus.subscribe("stock.changed", async () => {
      throw new Error("telegram is down");
    });
    bus.subscribe("stock.changed", after);

    const failures = await bus.publish("stock.changed", payload);
    expect(after).toHaveBeenCalledWith(payload);
    expect(failures).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(
      'event "stock.changed": a listener failed',
      expect.any(Error),
    );
  });

  it("each bus has its own listeners", async () => {
    const a = createEventBus<Events>();
    const b = createEventBus<Events>();
    const listener = vi.fn();
    a.subscribe("stock.changed", listener);
    await b.publish("stock.changed", payload);
    expect(listener).not.toHaveBeenCalled();
  });
});
