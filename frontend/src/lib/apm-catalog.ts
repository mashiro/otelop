// The built-in service summary, derived from OpenTelemetry semantic-convention
// metrics v1.45.0. docs/design/apm-summary-catalog.md records which metrics it
// includes and why. A section appears only when the service reports its
// metric; everything else stays in the Metrics tab.

// error.type is the error signal on every duration histogram the summary
// reads. A raw status code is not: which codes are errors differs by protocol
// and side (an HTTP 4xx fails a client call but not a server request).
export const ERROR_GROUP_BY = ["error.type"] as const;

// groupValues end with the error.type value; a missing attribute arrives as "".
export function isErrorGroup(groupValues: readonly string[]): boolean {
  return (groupValues.at(-1) ?? "") !== "";
}

// A Traces-tab filter, in the shape the filter editor drafts.
export interface TraceFilter {
  key: string;
  operator: "is" | "matches";
  value: string;
}

export interface DistributionSection {
  id: string;
  // Protocol name, as the section and the "not reported" note show it.
  title: string;
  metric: string;
  // Breakdown shown as table rows, with a header per attribute.
  groupBy: readonly string[];
  columns: readonly string[];
  // The spans behind one row, from the attributes semconv requires on spans:
  // a metric attribute such as http.route is not guaranteed on the span.
  traceFilters: (key: readonly string[]) => TraceFilter[];
}

export interface InboundSection extends DistributionSection {
  breakdownTitle: string;
  countLabel: string;
}

export type RuntimeKind =
  // A counter; the per-bucket delta over the bucket width is a rate.
  | "rate"
  // An up-down counter summed across its attribute series and instances.
  | "level"
  // A histogram drawn as its p95, which cannot be summed across groups.
  | "p95";

export type RuntimeUnit = "cores" | "By" | "By/s" | "count" | "s" | "s/s";

export type Runtime = "process" | "Go" | "JVM" | "Node.js" | ".NET";

// Keeps only the series whose attribute takes one of these values.
export interface SeriesMatch {
  attribute: string;
  values: readonly string[];
}

export interface RuntimeSeries {
  metric: string;
  match?: SeriesMatch;
}

export interface RuntimePanel extends RuntimeSeries {
  title: string;
  runtime: Runtime;
  kind: RuntimeKind;
  unit: RuntimeUnit;
  // Drawn as a dashed line on the same chart: the first reported candidate,
  // a level in the panel's unit.
  limits?: readonly RuntimeSeries[];
  // A runtime's own figure stands in only when the process metric is absent.
  unless?: string;
}

// Route templates ("/cart/{id}", "/users/:id") as url.path wildcards.
export function routeToPathPattern(route: string): string {
  return route.replace(/\{[^}]*\}|:[^/]+/g, "*");
}

function spanFilters(
  kind: "Server" | "Client" | "Consumer" | null,
  attributes: readonly (readonly [string, string])[],
): TraceFilter[] {
  return [
    ...(kind ? [{ key: "kind", operator: "is", value: kind } satisfies TraceFilter] : []),
    ...attributes
      .filter(([, value]) => value !== "")
      .map(([key, value]): TraceFilter => ({ key: `attributes.${key}`, operator: "is", value })),
  ];
}

const CPU_LIMITS: readonly RuntimeSeries[] = [
  { metric: "go.processor.limit" },
  { metric: "jvm.cpu.count" },
  { metric: "dotnet.process.cpu.count" },
];

const USER_AND_SYSTEM: SeriesMatch = { attribute: "cpu.mode", values: ["user", "system"] };
const JVM_HEAP: SeriesMatch = { attribute: "jvm.memory.type", values: ["heap"] };

export const APM_CATALOG = {
  inbound: [
    {
      id: "http",
      title: "HTTP",
      metric: "http.server.request.duration",
      groupBy: ["http.request.method", "http.route"],
      columns: ["Method", "Route"],
      breakdownTitle: "Endpoints",
      countLabel: "Requests",
      // Server spans require url.path and http.request.method; http.route is
      // only conditionally present, so the route matches url.path as a pattern.
      traceFilters: ([method = "", route = ""]) => {
        const filters = spanFilters("Server", [["http.request.method", method]]);
        if (route === "") return filters;
        const pattern = routeToPathPattern(route);
        return [
          ...filters,
          {
            key: "attributes.url.path",
            operator: pattern.includes("*") ? "matches" : "is",
            value: pattern,
          },
        ];
      },
    },
    {
      id: "rpc",
      title: "RPC",
      metric: "rpc.server.call.duration",
      groupBy: ["rpc.method"],
      columns: ["Method"],
      breakdownTitle: "Methods",
      countLabel: "Calls",
      traceFilters: ([method = ""]) => spanFilters("Server", [["rpc.method", method]]),
    },
    {
      id: "messaging",
      title: "Messaging",
      metric: "messaging.process.duration",
      groupBy: ["messaging.system.name", "messaging.destination.name"],
      columns: ["System", "Destination"],
      breakdownTitle: "Destinations",
      countLabel: "Operations",
      traceFilters: ([system = "", destination = ""]) =>
        spanFilters("Consumer", [
          ["messaging.system.name", system],
          ["messaging.destination.name", destination],
        ]),
    },
  ] satisfies InboundSection[],
  dependencies: [
    {
      id: "http",
      title: "HTTP",
      metric: "http.client.request.duration",
      groupBy: ["server.address"],
      columns: ["server.address"],
      traceFilters: ([address = ""]) => spanFilters("Client", [["server.address", address]]),
    },
    {
      id: "rpc",
      title: "RPC",
      metric: "rpc.client.call.duration",
      groupBy: ["server.address"],
      columns: ["server.address"],
      traceFilters: ([address = ""]) => spanFilters("Client", [["server.address", address]]),
    },
    {
      id: "database",
      title: "Database",
      metric: "db.client.operation.duration",
      groupBy: ["db.system.name", "db.namespace"],
      columns: ["db.system.name · db.namespace"],
      traceFilters: ([system = "", namespace = ""]) =>
        spanFilters("Client", [
          ["db.system.name", system],
          ["db.namespace", namespace],
        ]),
    },
    {
      id: "messaging",
      title: "Messaging",
      metric: "messaging.client.operation.duration",
      groupBy: ["messaging.system.name", "messaging.destination.name"],
      columns: ["messaging.system.name · messaging.destination.name"],
      // Broker calls span Producer and Client kinds depending on the
      // operation, so the destination alone finds them.
      traceFilters: ([system = "", destination = ""]) =>
        spanFilters(null, [
          ["messaging.system.name", system],
          ["messaging.destination.name", destination],
        ]),
    },
  ] satisfies DistributionSection[],
  // Charts drawn inside a dependency's section rather than under Runtime.
  dependencyPanels: {
    database: [
      {
        metric: "db.client.connection.count",
        match: { attribute: "db.client.connection.state", values: ["used"] },
        title: "Connections in use",
        runtime: "process",
        kind: "level",
        unit: "count",
        limits: [{ metric: "db.client.connection.limit" }],
      },
    ],
  } satisfies Record<string, RuntimePanel[]>,
  // CPU, then memory, then GC pressure, then concurrency.
  runtime: [
    {
      metric: "process.cpu.time",
      match: USER_AND_SYSTEM,
      title: "CPU",
      runtime: "process",
      kind: "rate",
      unit: "cores",
      limits: CPU_LIMITS,
    },
    {
      metric: "jvm.cpu.time",
      title: "CPU",
      runtime: "JVM",
      kind: "rate",
      unit: "cores",
      limits: CPU_LIMITS,
      unless: "process.cpu.time",
    },
    {
      metric: "dotnet.process.cpu.time",
      match: USER_AND_SYSTEM,
      title: "CPU",
      runtime: ".NET",
      kind: "rate",
      unit: "cores",
      limits: CPU_LIMITS,
      unless: "process.cpu.time",
    },
    {
      metric: "process.memory.usage",
      title: "Memory",
      runtime: "process",
      kind: "level",
      unit: "By",
    },
    {
      metric: "dotnet.process.memory.working_set",
      title: "Memory",
      runtime: ".NET",
      kind: "level",
      unit: "By",
      unless: "process.memory.usage",
    },
    {
      metric: "go.memory.used",
      title: "Go memory",
      runtime: "Go",
      kind: "level",
      unit: "By",
      limits: [{ metric: "go.memory.limit" }],
    },
    {
      metric: "jvm.memory.used",
      match: JVM_HEAP,
      title: "Heap",
      runtime: "JVM",
      kind: "level",
      unit: "By",
      limits: [{ metric: "jvm.memory.limit", match: JVM_HEAP }],
    },
    {
      metric: "v8js.memory.heap.used",
      title: "V8 heap",
      runtime: "Node.js",
      kind: "level",
      unit: "By",
    },
    {
      metric: "dotnet.gc.last_collection.heap.size",
      title: "GC heap",
      runtime: ".NET",
      kind: "level",
      unit: "By",
    },
    {
      metric: "go.memory.allocated",
      title: "Allocation rate",
      runtime: "Go",
      kind: "rate",
      unit: "By/s",
    },
    {
      metric: "dotnet.gc.heap.total_allocated",
      title: "Allocation rate",
      runtime: ".NET",
      kind: "rate",
      unit: "By/s",
    },
    {
      metric: "go.goroutine.count",
      title: "Goroutines",
      runtime: "Go",
      kind: "level",
      unit: "count",
    },
    {
      metric: "go.schedule.duration",
      title: "Scheduling delay",
      runtime: "Go",
      kind: "p95",
      unit: "s",
    },
    { metric: "jvm.thread.count", title: "Threads", runtime: "JVM", kind: "level", unit: "count" },
    {
      metric: "nodejs.eventloop.time",
      match: { attribute: "nodejs.eventloop.state", values: ["active"] },
      title: "Event loop busy",
      runtime: "Node.js",
      kind: "rate",
      unit: "s/s",
    },
    {
      metric: "dotnet.thread_pool.queue.length",
      title: "Thread-pool queue",
      runtime: ".NET",
      kind: "level",
      unit: "count",
    },
  ] satisfies RuntimePanel[],
} as const;

export interface PlannedDependency {
  section: DistributionSection;
  panels: RuntimePanel[];
}

export interface SummaryPlan {
  inbound: InboundSection[];
  dependencies: PlannedDependency[];
  runtime: RuntimePanel[];
  missing: string[];
  isEmpty: boolean;
}

function reportedPanels(
  panels: readonly RuntimePanel[],
  reported: ReadonlySet<string>,
): RuntimePanel[] {
  return panels.filter(
    (panel) => reported.has(panel.metric) && !(panel.unless && reported.has(panel.unless)),
  );
}

export function summaryPlan(reported: ReadonlySet<string>): SummaryPlan {
  const inbound = APM_CATALOG.inbound.filter((section) => reported.has(section.metric));
  const dependencyPanels: Record<string, readonly RuntimePanel[]> = APM_CATALOG.dependencyPanels;
  const dependencies = APM_CATALOG.dependencies
    .filter((section) => reported.has(section.metric))
    .map((section) => ({
      section,
      panels: reportedPanels(dependencyPanels[section.id] ?? [], reported),
    }));
  const runtime = reportedPanels(APM_CATALOG.runtime, reported);
  const missing = [
    ...(inbound.length ? [] : ["Inbound"]),
    ...(dependencies.length ? [] : ["Dependencies"]),
    ...(runtime.length ? [] : ["Runtime"]),
  ];
  return {
    inbound,
    dependencies,
    runtime,
    missing,
    isEmpty: inbound.length === 0 && dependencies.length === 0 && runtime.length === 0,
  };
}

// The first limit candidate the service reports, if any.
export function panelLimit(
  panel: RuntimePanel,
  reported: ReadonlySet<string>,
): RuntimeSeries | undefined {
  return panel.limits?.find((limit) => reported.has(limit.metric));
}

const RUNTIME_ORDER: readonly Runtime[] = ["Go", "JVM", "Node.js", ".NET", "process"];

export function runtimeLabel(panels: readonly RuntimePanel[]): string {
  const runtimes = new Set(panels.map((panel) => panel.runtime));
  return RUNTIME_ORDER.filter((runtime) => runtimes.has(runtime)).join(" · ");
}
