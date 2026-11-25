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

export interface DistributionSection {
  metric: string;
  // Breakdown shown as table rows.
  groupBy: readonly string[];
  errors: ErrorRule;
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
  // An up-down counter or gauge summed across its attribute series.
  | "level";

export interface RuntimePanel {
  metric: string;
  title: string;
  runtime: "process" | "Go" | "JVM" | "Node.js";
  kind: RuntimeKind;
  unit: "cores" | "By" | "count" | "s" | "ratio";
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
    },
    {
      id: "database",
      title: "Database",
      missingLabel: "Database dependencies",
      keyLabel: "db.system.name · db.namespace",
      metric: "db.client.operation.duration",
      groupBy: ["db.system.name", "db.namespace"],
      errors: { groupBy: ["db.response.status_code", "error.type"], minStatus: null },
    },
  ] satisfies DependencySection[],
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
    {
      metric: "go.goroutine.count",
      title: "Goroutines",
      runtime: "Go",
      kind: "level",
      unit: "count",
    },
    { metric: "go.memory.gc.goal", title: "GC goal", runtime: "Go", kind: "level", unit: "By" },
    {
      metric: "jvm.cpu.recent_utilization",
      title: "CPU utilization",
      runtime: "JVM",
      kind: "level",
      unit: "ratio",
    },
    { metric: "jvm.memory.used", title: "Memory used", runtime: "JVM", kind: "level", unit: "By" },
    { metric: "jvm.thread.count", title: "Threads", runtime: "JVM", kind: "level", unit: "count" },
    {
      metric: "nodejs.eventloop.utilization",
      title: "Event loop utilization",
      runtime: "Node.js",
      kind: "level",
      unit: "ratio",
    },
    {
      metric: "nodejs.eventloop.delay.p99",
      title: "Event loop delay p99",
      runtime: "Node.js",
      kind: "level",
      unit: "s",
    },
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
  const order = ["Go", "JVM", "Node.js", "process"] as const;
  return order.filter((runtime) => runtimes.has(runtime)).join(" · ");
}
