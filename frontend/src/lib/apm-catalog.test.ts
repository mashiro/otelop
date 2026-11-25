import { describe, expect, it } from "vite-plus/test";
import {
  APM_CATALOG,
  isErrorGroup,
  routeToPathPattern,
  runtimeLabel,
  summaryPlan,
} from "./apm-catalog";

describe("summaryPlan", () => {
  it("includes only sections whose semantic-convention metric the service reports", () => {
    const plan = summaryPlan(new Set(["http.server.request.duration", "go.goroutine.count"]));
    expect(plan.inbound?.metric).toBe("http.server.request.duration");
    expect(plan.dependencies).toEqual([]);
    expect(plan.runtime.map((panel) => panel.metric)).toEqual(["go.goroutine.count"]);
  });

  it("decides runtime panels one metric at a time", () => {
    const plan = summaryPlan(new Set(["go.memory.used", "process.cpu.time"]));
    expect(plan.runtime.map((panel) => panel.metric)).toEqual([
      "process.cpu.time",
      "go.memory.used",
    ]);
  });

  // CPU, then memory, then concurrency, so related panels sit together.
  it("orders Go panels by concern", () => {
    const plan = summaryPlan(
      new Set(["go.goroutine.count", "go.memory.gc.goal", "go.memory.used", "process.cpu.time"]),
    );
    expect(plan.runtime.map((panel) => panel.metric)).toEqual([
      "process.cpu.time",
      "go.memory.used",
      "go.memory.gc.goal",
      "go.goroutine.count",
    ]);
  });

  it("orders JVM panels the same way", () => {
    const plan = summaryPlan(
      new Set(["jvm.thread.count", "jvm.memory.used", "process.memory.usage", "process.cpu.time"]),
    );
    expect(plan.runtime.map((panel) => panel.metric)).toEqual([
      "process.cpu.time",
      "process.memory.usage",
      "jvm.memory.used",
      "jvm.thread.count",
    ]);
  });

  it("lists catalog sections the service does not report", () => {
    const plan = summaryPlan(new Set(["db.client.operation.duration"]));
    expect(plan.inbound).toBeUndefined();
    expect(plan.dependencies.map((dep) => dep.id)).toEqual(["database"]);
    expect(plan.missing).toEqual(["Inbound", "HTTP dependencies", "Runtime"]);
  });

  it("is empty for a service without standard metrics", () => {
    const plan = summaryPlan(new Set(["claude_code.token.usage"]));
    expect(plan.isEmpty).toBe(true);
  });
});

describe("isErrorGroup", () => {
  const inbound = APM_CATALOG.inbound.errors;
  it("counts a server request as failed when error.type is set or the status is 5xx", () => {
    expect(isErrorGroup(inbound, ["500", ""])).toBe(true);
    expect(isErrorGroup(inbound, ["200", "timeout"])).toBe(true);
    expect(isErrorGroup(inbound, ["", "java.net.SocketException"])).toBe(true);
    expect(isErrorGroup(inbound, ["404", ""])).toBe(false);
    expect(isErrorGroup(inbound, ["200", ""])).toBe(false);
  });

  it("treats 4xx as a failure for outbound HTTP calls", () => {
    const http = APM_CATALOG.dependencies.find((dep) => dep.id === "http")!.errors;
    expect(isErrorGroup(http, ["404", ""])).toBe(true);
    expect(isErrorGroup(http, ["302", ""])).toBe(false);
  });

  it("uses error.type alone for database calls", () => {
    const db = APM_CATALOG.dependencies.find((dep) => dep.id === "database")!.errors;
    expect(isErrorGroup(db, ["", "timeout"])).toBe(true);
    expect(isErrorGroup(db, ["", ""])).toBe(false);
  });
});

describe("runtime panels", () => {
  // Summing a ratio or a per-instance delay across instances is meaningless;
  // only additive levels and CPU time belong in the service total.
  it("leave out per-instance ratios and delays", () => {
    const metrics = APM_CATALOG.runtime.map((panel) => panel.metric);
    expect(metrics).not.toContain("jvm.cpu.recent_utilization");
    expect(metrics).not.toContain("nodejs.eventloop.utilization");
    expect(metrics).not.toContain("nodejs.eventloop.delay.p99");
  });
});

describe("runtimeLabel", () => {
  it("names the runtimes whose metrics are present", () => {
    expect(runtimeLabel(new Set(["go.goroutine.count", "process.cpu.time"]))).toBe("Go · process");
    expect(runtimeLabel(new Set(["jvm.thread.count"]))).toBe("JVM");
    expect(runtimeLabel(new Set(["jvm.memory.used", "process.cpu.time"]))).toBe("JVM · process");
  });
});

// Spans only guarantee what semconv requires of them: server spans carry
// url.path and http.request.method, while http.route is conditional.
describe("trace drill-down", () => {
  it("finds an endpoint's server spans by method and path", () => {
    expect(APM_CATALOG.inbound.traceFilters(["GET", "/api/cart/{id}"])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.http.request.method", operator: "is", value: "GET" },
      { key: "attributes.url.path", operator: "matches", value: "/api/cart/*" },
    ]);
  });

  it("matches a literal route exactly", () => {
    expect(APM_CATALOG.inbound.traceFilters(["POST", "/graphql"]).at(-1)).toEqual({
      key: "attributes.url.path",
      operator: "is",
      value: "/graphql",
    });
  });

  it("skips attributes the breakdown did not have", () => {
    expect(APM_CATALOG.inbound.traceFilters(["GET", ""])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.http.request.method", operator: "is", value: "GET" },
    ]);
  });

  it("finds dependency calls by their client-span attributes", () => {
    const [http, database] = APM_CATALOG.dependencies;
    expect(http.traceFilters(["payments.example.com"])).toEqual([
      { key: "kind", operator: "is", value: "Client" },
      { key: "attributes.server.address", operator: "is", value: "payments.example.com" },
    ]);
    expect(database.traceFilters(["postgresql", "orders"])).toEqual([
      { key: "kind", operator: "is", value: "Client" },
      { key: "attributes.db.system.name", operator: "is", value: "postgresql" },
      { key: "attributes.db.namespace", operator: "is", value: "orders" },
    ]);
  });
});

describe("routeToPathPattern", () => {
  it.each([
    ["/api/cart/{id}", "/api/cart/*"],
    ["/users/:id/orders/:order", "/users/*/orders/*"],
    ["/static/*", "/static/*"],
    ["/graphql", "/graphql"],
  ])("turns %s into %s", (route, pattern) => {
    expect(routeToPathPattern(route)).toBe(pattern);
  });
});
