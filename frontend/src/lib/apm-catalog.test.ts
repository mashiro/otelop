import { describe, expect, it } from "vite-plus/test";
import {
  APM_CATALOG,
  inboundSections,
  type DistributionSection,
  type DistributionSource,
  panelLimit,
  routeToPathPattern,
  runtimeLabel,
  summaryPlan,
} from "./apm-catalog";

// Reported metric names, each with the unit semconv gives it today.
const reported = (names: readonly string[], units: Record<string, string> = {}) =>
  new Map(names.map((name) => [name, units[name] ?? "s"]));

const metrics = (panels: readonly { metric: string }[]) => panels.map((panel) => panel.metric);

describe("summaryPlan", () => {
  it("includes only sections whose semantic-convention metric the service reports", () => {
    const plan = summaryPlan(reported(["http.server.request.duration", "custom.metric"]));
    expect(plan.inbound.map((section) => section.id)).toEqual(["http"]);
    expect(plan.dependencies).toEqual([]);
    expect(plan.runtime).toEqual([]);
  });

  it("shows a section per protocol the service receives", () => {
    const plan = summaryPlan(
      reported(["messaging.process.duration", "http.server.request.duration"]),
    );
    expect(plan.inbound.map((section) => section.id)).toEqual(["http", "messaging"]);
  });

  // CPU, then memory, then GC pressure, then concurrency.
  it("orders Go panels by concern", () => {
    const plan = summaryPlan(
      reported([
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
      reported(["jvm.thread.count", "jvm.memory.used", "process.memory.usage", "process.cpu.time"]),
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
    expect(metrics(summaryPlan(reported(dotnet)).runtime)).toEqual(dotnet);
    expect(
      metrics(
        summaryPlan(reported([...dotnet, "process.cpu.time", "process.memory.usage"])).runtime,
      ),
    ).toEqual(["process.cpu.time", "process.memory.usage"]);
    expect(metrics(summaryPlan(reported(["jvm.cpu.time", "process.cpu.time"])).runtime)).toEqual([
      "process.cpu.time",
    ]);
  });

  it("puts the connection pool with the database it serves", () => {
    const plan = summaryPlan(
      reported(["db.client.operation.duration", "db.client.connection.count"]),
    );
    expect(plan.dependencies.map(({ section }) => section.id)).toEqual(["database"]);
    expect(metrics(plan.dependencies[0].panels)).toEqual(["db.client.connection.count"]);
    expect(plan.runtime).toEqual([]);
  });

  it("lists the parts the service does not report", () => {
    const plan = summaryPlan(reported(["db.client.operation.duration"]));
    expect(plan.inbound).toEqual([]);
    expect(plan.missing).toEqual(["Inbound", "Runtime"]);
  });

  it("is empty for a service without standard metrics", () => {
    const plan = summaryPlan(reported(["claude_code.token.usage"]));
    expect(plan.isEmpty).toBe(true);
  });
});

describe("panelLimit", () => {
  const cpu = APM_CATALOG.runtime.find((panel) => panel.metric === "process.cpu.time")!;

  it("takes the CPU limit of whichever runtime reports one", () => {
    expect(panelLimit(cpu, reported(["process.cpu.time", "jvm.cpu.count"]))?.metric).toBe(
      "jvm.cpu.count",
    );
    expect(panelLimit(cpu, reported(["process.cpu.time", "go.processor.limit"]))?.metric).toBe(
      "go.processor.limit",
    );
  });

  it("draws no limit when none is reported", () => {
    expect(panelLimit(cpu, reported(["process.cpu.time"]))).toBeUndefined();
  });
});

describe("error rules", () => {
  const renamed = (list: readonly DistributionSection[], id: string): DistributionSource => {
    const legacy = list.find((entry) => entry.id === id)?.legacy;
    if (!legacy) throw new Error(`${id} has no earlier name`);
    return legacy;
  };
  const http = renamed(APM_CATALOG.inbound, "http");
  const rpc = renamed(APM_CATALOG.inbound, "rpc");
  const httpClient = renamed(APM_CATALOG.dependencies, "http");
  const rpcClient = renamed(APM_CATALOG.dependencies, "rpc");

  it("counts a call as failed exactly when error.type is set", () => {
    for (const current of [...APM_CATALOG.inbound, ...APM_CATALOG.dependencies]) {
      expect(current.errorGroupBy).toEqual(["error.type"]);
      expect(current.isError(["timeout"])).toBe(true);
      expect(current.isError(["500"])).toBe(true);
      expect(current.isError([""])).toBe(false);
    }
  });

  it("reads a renamed HTTP metric's status code under either attribute name", () => {
    expect(http.errorGroupBy).toEqual(["http.response.status_code", "http.status_code"]);
    expect(http.isError(["", "503"])).toBe(true);
    expect(http.isError(["503", ""])).toBe(true);
  });

  it("fails a renamed HTTP server metric on 5xx only", () => {
    const failed = (status: string) => http.isError(["", status]);
    expect(["200", "302", "404", "499"].map(failed)).toEqual([false, false, false, false]);
    expect(["500", "503"].map(failed)).toEqual([true, true]);
  });

  it("fails a renamed HTTP client metric on 4xx and 5xx", () => {
    const failed = (status: string) => httpClient.isError(["", status]);
    expect(["200", "302"].map(failed)).toEqual([false, false]);
    expect(["400", "404", "500", "504"].map(failed)).toEqual([true, true, true, true]);
  });

  it("fails a renamed RPC server metric only on the codes that are the server's fault", () => {
    const failed = (status: number) => rpc.isError([String(status)]);
    const codes = Array.from({ length: 17 }, (_, code) => code);
    expect(codes.filter(failed)).toEqual([2, 4, 12, 13, 14, 15]);
  });

  it("fails a renamed RPC client metric on every code but OK", () => {
    const failed = (status: number) => rpcClient.isError([String(status)]);
    const codes = Array.from({ length: 17 }, (_, code) => code);
    expect(codes.filter(failed)).toEqual(codes.slice(1));
  });

  it("does not count a request recorded without a status code as failed", () => {
    expect(http.isError(["", ""])).toBe(false);
    expect(httpClient.isError(["", ""])).toBe(false);
    expect(rpc.isError([""])).toBe(false);
    expect(rpcClient.isError([""])).toBe(false);
  });
});

describe("renamed metrics", () => {
  it("reads the current metric whenever the service reports it", () => {
    const [section] = inboundSections(
      reported(["rpc.server.call.duration", "rpc.server.duration"], {
        "rpc.server.duration": "ms",
      }),
    );
    expect(section.metric).toBe("rpc.server.call.duration");
    expect(section.secondsPerUnit).toBe(1);
    expect(section.groupBy).toEqual(["rpc.method"]);
  });

  it("falls back to the metric's earlier name, keeping the section it belongs to", () => {
    const [section] = inboundSections(
      reported(["rpc.server.duration"], { "rpc.server.duration": "ms" }),
    );
    expect(section).toMatchObject({
      id: "rpc",
      title: "RPC",
      metric: "rpc.server.duration",
      groupBy: ["rpc.service", "rpc.method"],
      errorGroupBy: ["rpc.grpc.status_code"],
      secondsPerUnit: 0.001,
    });
    expect("legacy" in section).toBe(false);
  });

  it("converts by the unit the metric declares, not by its name", () => {
    const unit = (declared: string) =>
      inboundSections(reported(["http.server.duration"], { "http.server.duration": declared }))[0]
        .secondsPerUnit;
    expect(unit("ms")).toBe(0.001);
    // The old name briefly carried seconds before the rename.
    expect(unit("s")).toBe(1);
  });

  it("covers each renamed duration metric on both sides", () => {
    const plan = summaryPlan(
      reported([
        "http.server.duration",
        "rpc.server.duration",
        "http.client.duration",
        "rpc.client.duration",
      ]),
    );
    expect(plan.inbound.map((entry) => entry.metric)).toEqual([
      "http.server.duration",
      "rpc.server.duration",
    ]);
    expect(plan.dependencies.map((entry) => entry.section.metric)).toEqual([
      "http.client.duration",
      "rpc.client.duration",
    ]);
    expect(plan.missing).toEqual(["Runtime"]);
  });

  it("shows a renamed metric's rows the way the current one names them", () => {
    const plan = summaryPlan(
      reported(["http.server.duration", "rpc.server.duration", "rpc.client.duration"]),
    );
    const [http, rpc] = plan.inbound;
    expect(http.rowKey?.(["", "GET", "/cart"])).toEqual(["GET", "/cart"]);
    expect(http.rowKey?.(["POST", "", "/cart"])).toEqual(["POST", "/cart"]);
    expect(rpc.rowKey?.(["ledger.v1.Ledger", "Post"])).toEqual(["ledger.v1.Ledger/Post"]);
    const peer = plan.dependencies[0].section;
    expect(peer.rowKey?.(["", "ledger.example.com"])).toEqual(["ledger.example.com"]);
    expect(peer.rowKey?.(["ledger.example.com", ""])).toEqual(["ledger.example.com"]);
  });

  it("finds a renamed metric's spans by the attributes those spans carry", () => {
    const plan = summaryPlan(
      reported(["http.server.duration", "rpc.server.duration", "rpc.client.duration"]),
    );
    const [http, rpc] = plan.inbound;
    expect(http.traceFilters(["", "GET", "/cart"])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.http.method", operator: "is", value: "GET" },
    ]);
    expect(rpc.traceFilters(["ledger.v1.Ledger", "Post"])).toEqual([
      { key: "kind", operator: "is", value: "Server" },
      { key: "attributes.rpc.service", operator: "is", value: "ledger.v1.Ledger" },
      { key: "attributes.rpc.method", operator: "is", value: "Post" },
    ]);
    expect(plan.dependencies[0].section.traceFilters(["", "ledger.example.com"])).toEqual([
      { key: "kind", operator: "is", value: "Client" },
      { key: "attributes.net.peer.name", operator: "is", value: "ledger.example.com" },
    ]);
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
    const label = (names: string[]) => runtimeLabel(summaryPlan(reported(names)).runtime);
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
