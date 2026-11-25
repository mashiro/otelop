// The built-in service summary, derived from OpenTelemetry semantic-convention
// metrics as published at https://opentelemetry.io/docs/specs/semconv/
// (checked 2026-11-26). A section appears only when the service reports its
// metric; everything else stays in the Metrics tab.

export interface ErrorRule {
  // Attributes grouped to classify a request, in the order isErrorGroup reads.
  groupBy: readonly string[];
  // Minimum status code counted as an error, read from groupBy[0]; null when
  // the convention defines failures by error.type alone.
  minStatus: number | null;
}

// A Traces-tab filter, in the shape the filter editor drafts.
export interface TraceFilter {
  key: string;
  operator: "is" | "matches";
  value: string;
}

export interface DistributionSection {
  metric: string;
  // Breakdown shown as table rows.
  groupBy: readonly string[];
  errors: ErrorRule;
  // The spans behind one row, from the attributes semconv requires on spans:
  // a metric attribute such as http.route is not guaranteed on the span.
  traceFilters: (key: readonly string[]) => TraceFilter[];
}

export interface DependencySection extends DistributionSection {
  id: "http" | "database";
  title: string;
  missingLabel: string;
  keyLabel: string;
}

export type RuntimeKind =
  // A cumulative counter of seconds; the per-bucket delta over the bucket is cores.
  | "cpu"
  // An up-down counter summed across its attribute series and instances.
  // Per-instance ratios and delays (utilization, event loop delay) would be
  // meaningless summed, so the catalog leaves them to the Metrics tab.
  | "level";

export interface RuntimePanel {
  metric: string;
  title: string;
  runtime: "process" | "Go" | "JVM";
  kind: RuntimeKind;
  unit: "cores" | "By" | "count";
}

// Route templates ("/cart/{id}", "/users/:id") as url.path wildcards.
export function routeToPathPattern(route: string): string {
  return route.replace(/\{[^}]*\}|:[^/]+/g, "*");
}

function spanFilters(
  kind: "Server" | "Client",
  attributes: readonly (readonly [string, string])[],
): TraceFilter[] {
  return [
    { key: "kind", operator: "is", value: kind },
    ...attributes
      .filter(([, value]) => value !== "")
      .map(([key, value]): TraceFilter => ({ key: `attributes.${key}`, operator: "is", value })),
  ];
}

const SERVER_ERRORS: ErrorRule = {
  // error.type is set for failures; a 5xx without it still failed (HTTP span status).
  groupBy: ["http.response.status_code", "error.type"],
  minStatus: 500,
};

export const APM_CATALOG = {
  inbound: {
    metric: "http.server.request.duration",
    groupBy: ["http.request.method", "http.route"],
    errors: SERVER_ERRORS,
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
  } satisfies DistributionSection,
  dependencies: [
    {
      id: "http",
      title: "HTTP",
      missingLabel: "HTTP dependencies",
      keyLabel: "server.address",
      metric: "http.client.request.duration",
      groupBy: ["server.address"],
      // Client spans treat 4xx as errors too.
      errors: { groupBy: ["http.response.status_code", "error.type"], minStatus: 400 },
      traceFilters: ([address = ""]) => spanFilters("Client", [["server.address", address]]),
    },
    {
      id: "database",
      title: "Database",
      missingLabel: "Database dependencies",
      keyLabel: "db.system.name · db.namespace",
      metric: "db.client.operation.duration",
      groupBy: ["db.system.name", "db.namespace"],
      errors: { groupBy: ["db.response.status_code", "error.type"], minStatus: null },
      traceFilters: ([system = "", namespace = ""]) =>
        spanFilters("Client", [
          ["db.system.name", system],
          ["db.namespace", namespace],
        ]),
    },
  ] satisfies DependencySection[],
  // CPU, then memory, then concurrency, so related panels sit together.
  runtime: [
    { metric: "process.cpu.time", title: "CPU", runtime: "process", kind: "cpu", unit: "cores" },
    {
      metric: "process.memory.usage",
      title: "Memory",
      runtime: "process",
      kind: "level",
      unit: "By",
    },
    { metric: "go.memory.used", title: "Memory used", runtime: "Go", kind: "level", unit: "By" },
    { metric: "go.memory.gc.goal", title: "GC goal", runtime: "Go", kind: "level", unit: "By" },
    { metric: "jvm.memory.used", title: "Memory used", runtime: "JVM", kind: "level", unit: "By" },
    {
      metric: "go.goroutine.count",
      title: "Goroutines",
      runtime: "Go",
      kind: "level",
      unit: "count",
    },
    { metric: "jvm.thread.count", title: "Threads", runtime: "JVM", kind: "level", unit: "count" },
  ] satisfies RuntimePanel[],
} as const;

export interface SummaryPlan {
  inbound: DistributionSection | undefined;
  dependencies: DependencySection[];
  runtime: RuntimePanel[];
  missing: string[];
  isEmpty: boolean;
}

export function summaryPlan(reported: ReadonlySet<string>): SummaryPlan {
  const inbound = reported.has(APM_CATALOG.inbound.metric) ? APM_CATALOG.inbound : undefined;
  const dependencies = APM_CATALOG.dependencies.filter((dep) => reported.has(dep.metric));
  const runtime = APM_CATALOG.runtime.filter((panel) => reported.has(panel.metric));
  const missing = [
    ...(inbound ? [] : ["Inbound"]),
    ...APM_CATALOG.dependencies
      .filter((dep) => !reported.has(dep.metric))
      .map((dep) => dep.missingLabel),
    ...(runtime.length ? [] : ["Runtime"]),
  ];
  return {
    inbound,
    dependencies,
    runtime,
    missing,
    isEmpty: !inbound && dependencies.length === 0 && runtime.length === 0,
  };
}

// groupValues follow rule.groupBy: [status code, error.type]. Missing
// attributes arrive as "".
export function isErrorGroup(rule: ErrorRule, groupValues: readonly string[]): boolean {
  const [status = "", errorType = ""] = groupValues;
  if (errorType !== "") return true;
  if (rule.minStatus === null) return false;
  const code = Number(status);
  return status !== "" && Number.isFinite(code) && code >= rule.minStatus;
}

export function runtimeLabel(reported: ReadonlySet<string>): string {
  const runtimes = new Set(
    APM_CATALOG.runtime.filter((panel) => reported.has(panel.metric)).map((panel) => panel.runtime),
  );
  const order = ["Go", "JVM", "process"] as const;
  return order.filter((runtime) => runtimes.has(runtime)).join(" · ");
}
