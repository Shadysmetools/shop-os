import { describe, expect, it, vi } from "vitest";

import { createAppEvents } from "@/lib/events/app-events";

import { FakeStockAlertRepository } from "./fake-stock-alert-repository";
import { watchLowStock } from "./low-stock-observer";

// T-INV-4: the LowStockObserver listens to the event bus and keeps the
// alerts right. The stock code only publishes; it never calls this.

function setup() {
  const repo = new FakeStockAlertRepository("shop-a");
  repo.addProduct("p1", "shop-a", 5, 6);
  const bus = createAppEvents();
  watchLowStock(bus, repo);
  return { repo, bus };
}

describe("LowStockObserver", () => {
  it("a sale takes stock to min: an alert opens", async () => {
    const { repo, bus } = setup();
    repo.move("p1", -1);
    await bus.publish("stock.changed", { shopId: "shop-a", productId: "p1" });
    expect(await repo.listOpen("shop-a")).toMatchObject([
      { productId: "p1", onHand: 5, minStock: 5 },
    ]);
  });

  it("min stock raised on the product form: an alert opens", async () => {
    const { repo, bus } = setup();
    repo.setMinStock("p1", 10);
    await bus.publish("product.saved", { shopId: "shop-a", productId: "p1" });
    expect(await repo.listOpen("shop-a")).toHaveLength(1);
  });

  it("a second listener is added without changing the stock code", async () => {
    const { repo, bus } = setup();
    const telegram = vi.fn();
    bus.subscribe("stock.changed", telegram);
    repo.move("p1", -2);
    const event = { shopId: "shop-a", productId: "p1" };
    expect(await bus.publish("stock.changed", event)).toEqual([]);
    expect(telegram).toHaveBeenCalledWith(event);
    expect(await repo.listOpen("shop-a")).toHaveLength(1);
  });

  it("the alert table is down: the failure is reported, others still run", async () => {
    const repo = new FakeStockAlertRepository("shop-a");
    vi.spyOn(repo, "sync").mockRejectedValue(new Error("down"));
    const bus = createAppEvents();
    watchLowStock(bus, repo);
    const other = vi.fn();
    bus.subscribe("stock.changed", other);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failures = await bus.publish("stock.changed", {
      shopId: "shop-a",
      productId: "p1",
    });
    expect(failures).toHaveLength(1);
    expect(other).toHaveBeenCalled();
  });
});
