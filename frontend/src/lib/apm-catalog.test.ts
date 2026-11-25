import { describe, expect, it } from "vite-plus/test";
import {
  APM_CATALOG,
  isErrorGroup,
  panelLimit,
  routeToPathPattern,
  runtimeLabel,
  summaryPlan,
} from "./apm-catalog";

const metrics = (panels: readonly { metric: string }[]) => panels.map((panel) => panel.metric);

describe("summaryPlan", () => {
  it("includes only sections whose semantic-convention metric the service reports", () => {
    const plan = summaryPlan(new Set(["http.server.request.duration", "custom.metric"]));
    expect(plan.inbound.map((section) => section.id)).toEqual(["http"]);
    expect(plan.dependencies).toEqual([]);
    expect(plan.runtime).toEqual([]);
  });

  it("shows a section per protocol the service receives", () => {
    const plan = summaryPlan(
      new Set(["messaging.process.duration", "http.server.request.duration"]),
    );
    expect(plan.inbound.map((section) => section.id)).toEqual(["http", "messaging"]);
  });

  // CPU, then memory, then GC pressure, then concurrency.
  it("orders Go panels by concern", () => {
    const plan = summaryPlan(
      new Set([
        "go.schedule.duration",
        "go.goroutine.count",
        "go.memory.allocated",
        "go.memory.used",
        "process.memory.usage",
        "process.cpu.time",
      ]),
    );
    expect(metrics(plan.runtime)).toEqual([
      "process.cpu.time",
      "process.memory.usage",
      "go.memory.used",
      "go.memory.allocated",
      "go.goroutine.count",
      "go.schedule.duration",
    ]);
  });

  it("orders JVM panels the same way", () => {
    const plan = summaryPlan(
      new Set(["jvm.thread.count", "jvm.memory.used", "process.memory.usage", "process.cpu.time"]),
    );
    expect(metrics(plan.runtime)).toEqual([
      "process.cpu.time",
      "process.memory.usage",
      "jvm.memory.used",
      "jvm.thread.count",
    ]);
  });

  it("uses a runtime's own CPU and memory only without the process metrics", () => {
    const dotnet = ["dotnet.process.cpu.time", "dotnet.process.memory.working_set"];
    expect(metrics(summaryPlan(new Set(dotnet)).runtime)).toEqual(dotnet);
    expect(
      metrics(
        summaryPlan(new Set([...dotnet, "process.cpu.time", "process.memory.usage"])).runtime,
      ),
    ).toEqual(["process.cpu.time", "process.memory.usage"]);
    expect(metrics(summaryPlan(new Set(["jvm.cpu.time", "process.cpu.time"])).runtime)).toEqual([
      "process.cpu.time",
    ]);
  });

  it("puts the connection pool with the database it serves", () => {
    const plan = summaryPlan(
      new Set(["db.client.operation.duration", "db.client.connection.count"]),
    );
    expect(plan.dependencies.map(({ section }) => section.id)).toEqual(["database"]);
    expect(metrics(plan.dependencies[0].panels)).toEqual(["db.client.connection.count"]);
    expect(plan.runtime).toEqual([]);
  });

  it("lists the parts the service does not report", () => {
    const plan = summaryPlan(new Set(["db.client.operation.duration"]));
    expect(plan.inbound).toEqual([]);
    expect(plan.missing).toEqual(["Inbound", "Runtime"]);
  });

  it("is empty for a service without standard metrics", () => {
    const plan = summaryPlan(new Set(["claude_code.token.usage"]));
    expect(plan.isEmpty).toBe(true);
  });
});

describe("panelLimit", () => {
  const cpu = APM_CATALOG.runtime.find((panel) => panel.metric === "process.cpu.time")!;

  it("takes the CPU limit of whichever runtime reports one", () => {
    expect(panelLimit(cpu, new Set(["process.cpu.time", "jvm.cpu.count"]))?.metric).toBe(
      "jvm.cpu.count",
    );
    expect(panelLimit(cpu, new Set(["process.cpu.time", "go.processor.limit"]))?.metric).toBe(
      "go.processor.limit",
    );
  });

  it("draws no limit when none is reported", () => {
    expect(panelLimit(cpu, new Set(["process.cpu.time"]))).toBeUndefined();
  });
});

describe("isErrorGroup", () => {
  it("counts a call as failed exactly when error.type is set", () => {
    expect(isErrorGroup(["GET", "/a", "timeout"])).toBe(true);
    expect(isErrorGroup(["500"])).toBe(true);
    expect(isErrorGroup(["GET", "/a", ""])).toBe(false);
    expect(isErrorGroup([""])).toBe(false);
  });
});

describe("runtime panels", () => {
  // Summing a ratio or a per-instance delay across instances is meaningless,
  // and GC time is time lost, not a resource running out.
  it("leave out per-instance ratios, delays and GC time", () => {
    const all = metrics(APM_CATALOG.runtime);
    for (const metric of [
      "jvm.cpu.recent_utilization",
      "nodejs.eventloop.utilization",
      "nodejs.eventloop.delay.p99",
      "jvm.gc.duration",
      "go.memory.gc.pause.duration",
      "go.memory.gc.goal",
    ]) {
      expect(all).not.toContain(metric);
    }
  });
});

describe("runtimeLabel", () => {
  it("names the runtimes whose panels are shown", () => {
    const label = (reported: string[]) => runtimeLabel(summaryPlan(new Set(reported)).runtime);
    expect(label(["go.memory.used", "process.cpu.time"])).toBe("Go · process");
    expect(label(["jvm.thread.count"])).toBe("JVM");
    expect(label(["v8js.memory.heap.used", "dotnet.gc.last_collection.heap.size"])).toBe(
      "Node.js · .NET",
    );
  });
});

// Spans only guarantee what semconv requires of them: server spans carry
// url.path and http.request.method, while http.route is conditional.
describe("trace drill-down", () => {
  const [http, rpc, messaging] = APM_CATALOG.inbound;

  it("finds an endpoint's server spans by method and path", () => {
    expect(http.traceFilters(["GET", "/api/cart/{id}"])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.http.request.method", operator: "is", value: "GET" },
      { key: "attributes.url.path", operator: "matches", value: "/api/cart/*" },
    ]);
  });

  it("matches a literal route exactly", () => {
    expect(http.traceFilters(["POST", "/graphql"]).at(-1)).toEqual({
      key: "attributes.url.path",
      operator: "is",
      value: "/graphql",
    });
  });

  it("skips attributes the breakdown did not have", () => {
    expect(http.traceFilters(["GET", ""])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.http.request.method", operator: "is", value: "GET" },
    ]);
  });

  it("finds RPC and message processing by their span attributes", () => {
    expect(rpc.traceFilters(["example.Cart/Get"])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.rpc.method", operator: "is", value: "example.Cart/Get" },
    ]);
    expect(messaging.traceFilters(["kafka", "orders"])).toEqual([
      { key: "kind", operator: "is", value: "Consumer" },
      { key: "attributes.messaging.system.name", operator: "is", value: "kafka" },
      { key: "attributes.messaging.destination.name", operator: "is", value: "orders" },
    ]);
  });

  it("finds dependency calls by their client-span attributes", () => {
    const [httpClient, , database, broker] = APM_CATALOG.dependencies;
    expect(broker.traceFilters(["kafka", "orders"])).toEqual([
      { key: "attributes.messaging.system.name", operator: "is", value: "kafka" },
      { key: "attributes.messaging.destination.name", operator: "is", value: "orders" },
    ]);
    expect(httpClient.traceFilters(["payments.example.com"])).toEqual([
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
