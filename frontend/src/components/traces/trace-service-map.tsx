import { ServiceMapView } from "@/components/service-map/service-map-view";
import { REMOTE_KIND_LABELS } from "@/components/service-map/service-map-format";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { useTraceServiceMap } from "@/hooks/use-service-map";
import { buildServiceMap, type ServiceMapEdge } from "@/lib/service-map";
import type { SpanData, TraceData } from "@/types/telemetry";

// Which remote system a span names and by which attributes, in the order
// the map reads them: a database, else a messaging system, else an address.
function remoteTargetOf(span: SpanData) {
  const has = (key: string) => typeof span.attributes[key] === "string" && span.attributes[key];
  if (has("db.system.name")) {
    return { kind: "DATABASE", keys: ["db.system.name", "db.namespace"] } as const;
  }
  if (has("messaging.system.name")) {
    return {
      kind: "MESSAGING",
      keys: ["messaging.system.name", "messaging.destination.name"],
    } as const;
  }
  return has("server.address") ? ({ kind: "ADDRESS", keys: ["server.address"] } as const) : null;
}

// The services of one trace and the calls it records between them.
export function TraceServiceMap({
  trace,
  live,
  onSelectSpan,
}: {
  trace: TraceData;
  // Whether spans are still arriving in the window the trace is shown in.
  live: boolean;
  // Leaves the map for the waterfall with this span selected.
  onSelectSpan: (span: SpanData) => void;
}) {
  const { edges, loading, error, retry } = useTraceServiceMap(trace.traceId, trace.spanCount, live);
  const spansByService = new Map<string, SpanData[]>();
  for (const span of trace.spans) {
    if (!span.serviceName) continue;
    const spans = spansByService.get(span.serviceName);
    if (spans) spans.push(span);
    else spansByService.set(span.serviceName, [span]);
  }
  const byId = new Map(trace.spans.map((span) => [span.spanId, span]));
  const parentService = (span: SpanData) => byId.get(span.parentSpanId)?.serviceName;
  // Whether a span is one this edge read as a parent-child or remote call:
  // operations of one name can belong to calls of several targets, and to a
  // synchronous and an asynchronous edge between one pair.
  const isCallOf = (span: SpanData, edge: ServiceMapEdge) => {
    const { target } = edge;
    if (target.kind !== "SERVICE") {
      const named = remoteTargetOf(span);
      return (
        named?.kind === target.kind &&
        named.keys.every((key) => (span.attributes[key] || undefined) === target.attributes[key])
      );
    }
    if (span.serviceName === edge.source) {
      const answers = trace.spans.filter(
        (child) => child.parentSpanId === span.spanId && child.serviceName === target.name,
      );
      const async = span.kind === "Producer" || answers.some((child) => child.kind === "Consumer");
      return answers.length > 0 && async === edge.async;
    }
    return parentService(span) === edge.source && (span.kind === "Consumer") === edge.async;
  };
  // A span link does not say here which service it points at, so a linking
  // span stands in for a call only when no parent-child call matches.
  const isLinkedCallOf = (span: SpanData, edge: ServiceMapEdge) =>
    edge.async &&
    edge.target.kind === "SERVICE" &&
    span.serviceName === edge.target.name &&
    span.linkCount > 0 &&
    parentService(span) !== edge.source;
  const first = (spans: readonly SpanData[] | undefined) =>
    spans?.length
      ? spans.reduce((earliest, span) =>
          span.startEpochNs < earliest.startEpochNs ? span : earliest,
        )
      : undefined;
  return (
    <ServiceMapView
      graph={edges && buildServiceMap(edges, [...spansByService.keys()])}
      label="Trace service map"
      loading={loading}
      error={error}
      retry={retry}
      empty={
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No services in this trace</EmptyTitle>
            <EmptyDescription>None of its spans carries a service.name.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
      nodeDetail={(node) => {
        if (node.kind !== "SERVICE") return REMOTE_KIND_LABELS[node.kind];
        const count = spansByService.get(node.label)?.length;
        // A service known only through a span link has its spans elsewhere.
        return count ? `${count} ${count === 1 ? "span" : "spans"}` : "Linked trace";
      }}
      onOpenNode={(node) => {
        const span = node.kind === "SERVICE" ? first(spansByService.get(node.label)) : undefined;
        return span && (() => onSelectSpan(span));
      }}
      linkLabel={({ edge }) =>
        edge.errors > 0 ? `×${edge.calls} · ${edge.errors} err` : `×${edge.calls}`
      }
      onOpenOperation={(operation) => {
        const edge = edges?.find((candidate) => candidate.operations.includes(operation));
        if (!edge) return undefined;
        const named = trace.spans.filter(
          (candidate) =>
            candidate.serviceName === operation.spanService &&
            candidate.kind === operation.spanKind &&
            candidate.name === operation.name,
        );
        const span =
          first(named.filter((candidate) => isCallOf(candidate, edge))) ??
          first(named.filter((candidate) => isLinkedCallOf(candidate, edge)));
        // The read span of a linked call lies in the other trace.
        return span && (() => onSelectSpan(span));
      }}
    />
  );
}
