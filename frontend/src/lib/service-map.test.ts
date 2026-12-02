import { describe, expect, it } from "vite-plus/test";
import {
  buildServiceMap,
  layoutServiceMap,
  mapRefetchMs,
  mapFrame,
  matchServiceMap,
  operationTraceFilters,
  panMapView,
  truncateLabel,
  viewBoxOf,
  zoomMapView,
  type ServiceMapEdge,
} from "./service-map";
import { makeServiceMapEdge as edge } from "@/test/factories";

const database = {
  kind: "DATABASE" as const,
  name: "postgresql",
  attributes: { "db.namespace": "shop", "db.system.name": "postgresql" },
};

describe("buildServiceMap", () => {
  it("draws one node per service and per remote system", () => {
    const map = buildServiceMap(
      [
        edge("frontend", { name: "checkout" }),
        edge("checkout", database),
        edge("catalog", database),
      ],
      ["frontend", "idle"],
    );
    expect(map.nodes.map((node) => [node.kind, node.label])).toEqual([
      ["SERVICE", "frontend"],
      ["SERVICE", "idle"],
      ["SERVICE", "checkout"],
      // The naming attribute leads, whatever order the attributes arrive in.
      ["DATABASE", "postgresql · shop"],
      ["SERVICE", "catalog"],
    ]);
    expect(map.links.map((link) => [link.source, link.target])).toEqual([
      ["SERVICE:frontend", "SERVICE:checkout"],
      ["SERVICE:checkout", map.nodes[3].id],
      ["SERVICE:catalog", map.nodes[3].id],
    ]);
  });

  it("keeps an address apart from a service of the same name", () => {
    const map = buildServiceMap(
      [
        edge("frontend", { name: "checkout" }),
        edge("frontend", {
          kind: "ADDRESS" as const,
          name: "checkout",
          attributes: { "server.address": "checkout" },
        }),
      ],
      [],
    );
    expect(map.nodes).toHaveLength(3);
  });

  it("keeps systems apart that differ only in an attribute equal to their name", () => {
    const map = buildServiceMap(
      [
        edge("app", { kind: "DATABASE", name: "mysql", attributes: { "db.system.name": "mysql" } }),
        edge("app", {
          kind: "DATABASE",
          name: "mysql",
          attributes: { "db.system.name": "mysql", "db.namespace": "mysql" },
        }),
      ],
      [],
    );
    expect(map.nodes.filter((node) => node.kind === "DATABASE").map((node) => node.label)).toEqual([
      "mysql",
      "mysql · mysql",
    ]);
    expect(new Set(map.links.map((link) => link.id)).size).toBe(2);
  });

  it("keeps a synchronous and an asynchronous call between one pair apart", () => {
    const map = buildServiceMap(
      [edge("orders", { name: "shipping" }), edge("orders", { name: "shipping" }, { async: true })],
      [],
    );
    expect(new Set(map.links.map((link) => link.id)).size).toBe(2);
  });
});

describe("matchServiceMap", () => {
  const map = buildServiceMap(
    [edge("frontend", { name: "checkout" }), edge("checkout", database)],
    ["frontend", "idle"],
  );

  it("returns every node for an empty query", () => {
    expect(matchServiceMap(map, " ")).toBe(map);
  });

  it("keeps matching nodes with the calls they take part in", () => {
    const matched = matchServiceMap(map, "POSTGRES");
    expect(matched.nodes.map((node) => node.label)).toEqual(["checkout", "postgresql · shop"]);
    expect(matched.links).toHaveLength(1);
  });
});

describe("layoutServiceMap", () => {
  it("places callers left of what they call, inside the canvas", () => {
    const layout = layoutServiceMap(
      buildServiceMap([edge("frontend", { name: "checkout" }), edge("checkout", database)], []),
    );
    const x = (label: string) => layout.nodes.find((node) => node.label === label)!.x;
    expect(x("frontend")).toBeLessThan(x("checkout"));
    expect(x("checkout")).toBeLessThan(x("postgresql · shop"));
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.links).toHaveLength(2);
    expect(layout.links[0].points.length).toBeGreaterThanOrEqual(2);
  });

  it("does not move nodes when the edges arrive in another order", () => {
    const edges = [edge("frontend", { name: "checkout" }), edge("frontend", database)];
    const place = (order: ServiceMapEdge[]) =>
      Object.fromEntries(
        layoutServiceMap(buildServiceMap(order, [])).nodes.map((node) => [
          node.id,
          [node.x, node.y],
        ]),
      );
    expect(place(edges.toReversed())).toEqual(place(edges));
  });

  it("lays out a cycle and a self-contained service", () => {
    const layout = layoutServiceMap(
      buildServiceMap([edge("a", { name: "b" }), edge("b", { name: "a" })], ["alone"]),
    );
    expect(layout.nodes).toHaveLength(3);
    expect(layout.links).toHaveLength(2);
  });
});

describe("map view", () => {
  const frame = { x: 0, y: 0, width: 1000, height: 500 };

  it("frames a large map whole and does not blow a small one up", () => {
    expect(mapFrame({ width: 1800, height: 1200 })).toEqual({
      x: 0,
      y: 0,
      width: 1800,
      height: 1200,
    });
    const small = mapFrame({ width: 400, height: 80 });
    expect(small.width).toBeGreaterThan(400);
    expect(small.height).toBeGreaterThan(80);
    // The map stays in the middle of its frame.
    expect(small.x + small.width / 2).toBe(200);
    expect(small.y + small.height / 2).toBe(40);
  });

  it("shows the whole frame until the view is moved", () => {
    expect(viewBoxOf(frame, null)).toEqual(frame);
  });

  it("zooms about the point under the cursor", () => {
    const view = zoomMapView(null, frame, { x: 250, y: 100 }, 2);
    expect(view.zoom).toBe(2);
    const box = viewBoxOf(frame, view);
    expect(box.width).toBe(500);
    expect(box.height).toBe(250);
    // The point keeps its share of the canvas: a quarter across, a fifth down.
    expect((250 - box.x) / box.width).toBeCloseTo(0.25);
    expect((100 - box.y) / box.height).toBeCloseTo(0.2);
  });

  it("stops zooming at the whole map and at the closest view", () => {
    expect(zoomMapView(null, frame, { x: 0, y: 0 }, 0.1)).toEqual({ zoom: 1, x: 500, y: 250 });
    expect(zoomMapView(null, frame, { x: 500, y: 250 }, 1000).zoom).toBe(8);
  });

  it("pans without leaving the frame", () => {
    const zoomed = zoomMapView(null, frame, { x: 500, y: 250 }, 2);
    expect(panMapView(zoomed, frame, 100, -50)).toEqual({ zoom: 2, x: 600, y: 200 });
    const edge = viewBoxOf(frame, panMapView(zoomed, frame, 10_000, 10_000));
    expect(edge.x + edge.width).toBe(1000);
    expect(edge.y + edge.height).toBe(500);
    expect(panMapView(null, frame, 100, 100)).toEqual({ zoom: 1, x: 500, y: 250 });
  });
});

describe("operationTraceFilters", () => {
  it("selects the spans the operation was read from", () => {
    const operation = { name: "INSERT", spanService: "checkout", spanKind: "Client" };
    expect(operationTraceFilters(edge("checkout", database), operation)).toEqual([
      { key: "kind", operator: "is", value: "Client" },
      { key: "name", operator: "is", value: "INSERT" },
      { key: "attributes.db.system.name", operator: "is", value: "postgresql" },
      { key: "attributes.db.namespace", operator: "is", value: "shop" },
    ]);
  });
});

describe("truncateLabel", () => {
  it("shortens only what does not fit", () => {
    expect(truncateLabel("checkout", 8)).toBe("checkout");
    expect(truncateLabel("checkout-api", 8)).toBe("checkou…");
  });
});

describe("mapRefetchMs", () => {
  const first = 1_000_000;
  const fixed = { firstReadAt: first, failed: false, live: false };

  it("reads a map again once the calls its first read left out have settled", () => {
    expect(mapRefetchMs({ ...fixed, readAt: first })).toBe(31_000);
    expect(mapRefetchMs({ ...fixed, readAt: first + 31_000 })).toBe(false);
  });

  it("still waits out the rest when the map was read again early", () => {
    expect(mapRefetchMs({ ...fixed, readAt: first + 5_000 })).toBe(26_000);
  });

  it("does not ask again after a read that failed", () => {
    expect(mapRefetchMs({ ...fixed, readAt: first, failed: true })).toBe(false);
  });

  it("keeps polling while spans can still arrive", () => {
    expect(mapRefetchMs({ ...fixed, readAt: first + 90_000, live: true })).toBe(30_000);
  });

  it("waits for the first result before timing the next", () => {
    expect(mapRefetchMs({ firstReadAt: undefined, readAt: 0, failed: false, live: false })).toBe(
      false,
    );
  });
});
