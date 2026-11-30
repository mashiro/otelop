// The built-in service summary, derived from OpenTelemetry semantic-convention
// metrics v1.45.0. docs/design/apm-summary-catalog.md records which metrics it
// includes and why. A section appears only when the service reports its
// metric, under its current name or the one it was renamed from; everything
// else stays in the Metrics tab.

// A Traces-tab filter, in the shape the filter editor drafts.
export interface TraceFilter {
  key: string;
  operator: "is" | "matches";
  value: string;
}

// Where one section's figures come from: a duration histogram and how to read
// its attributes.
export interface DistributionSource {
  metric: string;
  // Breakdown attributes; one table row per distinct combination.
  groupBy: readonly string[];
  // The row's cells, when they are not the groupBy values one to one.
  rowKey?: (values: readonly string[]) => string[];
  // Attributes that tell a failed request from a successful one, and the rule
  // over their values; a missing attribute arrives as "".
  errorGroupBy: readonly string[];
  isError: (values: readonly string[]) => boolean;
  // The rule in a few words, beside the error figure.
  errorRule: string;
  // The spans behind one row, from the attributes semconv requires on spans:
  // a metric attribute such as http.route is not guaranteed on the span.
  traceFilters: (values: readonly string[]) => TraceFilter[];
}

export interface DistributionSection extends DistributionSource {
  id: string;
  // Protocol name, as the section and the "not reported" note show it.
  title: string;
  // A header per row cell.
  columns: readonly string[];
  // The metric as it was named before semconv renamed it, read only when the
  // service does not report the current one.
  legacy?: DistributionSource;
}

export interface InboundSection extends DistributionSection {
  breakdownTitle: string;
  countLabel: string;
}

// A section bound to the metric the service reports.
export type Resolved<T extends DistributionSection> = Omit<T, "legacy"> & {
  // Durations are shown in seconds; a metric from before the rename may
  // report milliseconds.
  secondsPerUnit: number;
};

// error.type is the error signal on every current duration histogram.
const BY_ERROR_TYPE = {
  errorGroupBy: ["error.type"],
  isError: ([type = ""]: readonly string[]) => type !== "",
  errorRule: "error.type set",
} as const;

// Metrics from before error.type carry only a status code. Which codes are
// errors differs by protocol and side, as semconv defines for span status: an
// HTTP 4xx fails a client call but not a server request. A request recorded
// without a status code is not counted as an error.
const HTTP_STATUS = ["http.response.status_code", "http.status_code"] as const;
const statusFrom = (values: readonly string[]) => Number(values.find(Boolean) ?? Number.NaN);

const BY_HTTP_SERVER_STATUS = {
  errorGroupBy: HTTP_STATUS,
  isError: (values: readonly string[]) => statusFrom(values) >= 500,
  errorRule: "5xx status",
} as const;

const BY_HTTP_CLIENT_STATUS = {
  errorGroupBy: HTTP_STATUS,
  isError: (values: readonly string[]) => statusFrom(values) >= 400,
  errorRule: "4xx or 5xx status",
} as const;

// UNKNOWN, DEADLINE_EXCEEDED, UNIMPLEMENTED, INTERNAL, UNAVAILABLE, DATA_LOSS:
// the gRPC codes that are a server's own failure rather than the caller's.
const GRPC_SERVER_ERRORS: ReadonlySet<number> = new Set([2, 4, 12, 13, 14, 15]);

const BY_GRPC_SERVER_STATUS = {
  errorGroupBy: ["rpc.grpc.status_code"],
  isError: (values: readonly string[]) => GRPC_SERVER_ERRORS.has(statusFrom(values)),
  errorRule: "server-side gRPC status",
} as const;

const BY_GRPC_CLIENT_STATUS = {
  errorGroupBy: ["rpc.grpc.status_code"],
  isError: (values: readonly string[]) => statusFrom(values) > 0,
  errorRule: "gRPC status not OK",
} as const;

// The address attribute was renamed before the metrics were, so a metric
// under its old name carries either.
const PEER = ["server.address", "net.peer.name"] as const;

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
      ...BY_ERROR_TYPE,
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
      legacy: {
        metric: "http.server.duration",
        groupBy: ["http.request.method", "http.method", "http.route"],
        rowKey: ([method = "", oldMethod = "", route = ""]) => [method || oldMethod, route],
        ...BY_HTTP_SERVER_STATUS,
        // The path attribute changed name along with the method, so only the
        // method narrows the spans.
        traceFilters: ([method = "", oldMethod = ""]) =>
          spanFilters("Server", [
            ["http.request.method", method],
            ["http.method", oldMethod],
          ]),
      },
    },
    {
      id: "rpc",
      title: "RPC",
      metric: "rpc.server.call.duration",
      ...BY_ERROR_TYPE,
      groupBy: ["rpc.method"],
      columns: ["Method"],
      breakdownTitle: "Methods",
      countLabel: "Calls",
      traceFilters: ([method = ""]) => spanFilters("Server", [["rpc.method", method]]),
      legacy: {
        metric: "rpc.server.duration",
        groupBy: ["rpc.service", "rpc.method"],
        // rpc.method is fully qualified today; it was the bare method name.
        rowKey: (values) => [values.filter(Boolean).join("/")],
        ...BY_GRPC_SERVER_STATUS,
        traceFilters: ([service = "", method = ""]) =>
          spanFilters("Server", [
            ["rpc.service", service],
            ["rpc.method", method],
          ]),
      },
    },
    {
      id: "messaging",
      title: "Messaging",
      metric: "messaging.process.duration",
      ...BY_ERROR_TYPE,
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
      ...BY_ERROR_TYPE,
      groupBy: ["server.address"],
      columns: ["server.address"],
      traceFilters: ([address = ""]) => spanFilters("Client", [["server.address", address]]),
      legacy: {
        metric: "http.client.duration",
        groupBy: PEER,
        rowKey: (values) => [values.find(Boolean) ?? ""],
        ...BY_HTTP_CLIENT_STATUS,
        traceFilters: ([address = "", peerName = ""]) =>
          spanFilters("Client", [
            ["server.address", address],
            ["net.peer.name", peerName],
          ]),
      },
    },
    {
      id: "rpc",
      title: "RPC",
      metric: "rpc.client.call.duration",
      ...BY_ERROR_TYPE,
      groupBy: ["server.address"],
      columns: ["server.address"],
      traceFilters: ([address = ""]) => spanFilters("Client", [["server.address", address]]),
      legacy: {
        metric: "rpc.client.duration",
        groupBy: PEER,
        rowKey: (values) => [values.find(Boolean) ?? ""],
        ...BY_GRPC_CLIENT_STATUS,
        traceFilters: ([address = "", peerName = ""]) =>
          spanFilters("Client", [
            ["server.address", address],
            ["net.peer.name", peerName],
          ]),
      },
    },
    {
      id: "database",
      title: "Database",
      metric: "db.client.operation.duration",
      ...BY_ERROR_TYPE,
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
      ...BY_ERROR_TYPE,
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
  section: Resolved<DistributionSection>;
  panels: RuntimePanel[];
}

export interface SummaryPlan {
  inbound: Resolved<InboundSection>[];
  dependencies: PlannedDependency[];
  runtime: RuntimePanel[];
  missing: string[];
  isEmpty: boolean;
}

// Metric names a service reports, with the unit each one declares.
export type ReportedMetrics = ReadonlyMap<string, string>;

const SECONDS_PER_UNIT: Record<string, number> = { s: 1, ms: 0.001 };

// The current metric when the service reports it, else the one it was renamed
// from; null when it reports neither.
export function resolveSection<T extends DistributionSection>(
  section: T,
  reported: ReportedMetrics,
): Resolved<T> | null {
  const { legacy, ...current } = section;
  const source = reported.has(section.metric)
    ? current
    : legacy && reported.has(legacy.metric)
      ? { ...current, ...legacy }
      : null;
  if (!source) return null;
  return { ...source, secondsPerUnit: SECONDS_PER_UNIT[reported.get(source.metric) ?? ""] ?? 1 };
}

function resolveSections<T extends DistributionSection>(
  sections: readonly T[],
  reported: ReportedMetrics,
): Resolved<T>[] {
  return sections.flatMap((section) => resolveSection(section, reported) ?? []);
}

export function inboundSections(reported: ReportedMetrics): Resolved<InboundSection>[] {
  return resolveSections<InboundSection>(APM_CATALOG.inbound, reported);
}

function reportedPanels(
  panels: readonly RuntimePanel[],
  reported: ReportedMetrics,
): RuntimePanel[] {
  return panels.filter(
    (panel) => reported.has(panel.metric) && !(panel.unless && reported.has(panel.unless)),
  );
}

export function summaryPlan(reported: ReportedMetrics): SummaryPlan {
  const inbound = inboundSections(reported);
  const dependencyPanels: Record<string, readonly RuntimePanel[]> = APM_CATALOG.dependencyPanels;
  const dependencies = resolveSections<DistributionSection>(APM_CATALOG.dependencies, reported).map(
    (section) => ({
      section,
      panels: reportedPanels(dependencyPanels[section.id] ?? [], reported),
    }),
  );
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
  reported: ReportedMetrics,
): RuntimeSeries | undefined {
  return panel.limits?.find((limit) => reported.has(limit.metric));
}

const RUNTIME_ORDER: readonly Runtime[] = ["Go", "JVM", "Node.js", ".NET", "process"];

export function runtimeLabel(panels: readonly RuntimePanel[]): string {
  const runtimes = new Set(panels.map((panel) => panel.runtime));
  return RUNTIME_ORDER.filter((runtime) => runtimes.has(runtime)).join(" · ");
}
