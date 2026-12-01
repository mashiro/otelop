import { describe, expect, it } from "vite-plus/test";
import {
  buildServiceMap,
  layoutServiceMap,
  matchServiceMap,
  operationTraceFilters,
  truncateLabel,
  type ServiceMapEdge,
} from "./service-map";

function edge(
  source: string,
  target: Partial<ServiceMapEdge["target"]> & { name: string },
  overrides: Partial<ServiceMapEdge> = {},
): ServiceMapEdge {
  return {
    source,
    target: { kind: "SERVICE", attributes: {}, ...target },
    async: false,
    calls: 1,
    errors: 0,
    p95Ms: 1,
    operationCount: 0,
    operations: [],
    ...overrides,
  };
}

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
