import { ServiceMapView } from "@/components/service-map/service-map-view";
import { REMOTE_KIND_LABELS } from "@/components/service-map/service-map-format";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { useTraceServiceMap } from "@/hooks/use-service-map";
import { buildServiceMap, type ServiceMapEdge } from "@/lib/service-map";
import type { SpanData, TraceData } from "@/types/telemetry";

// The services of one trace and the calls it records between them.
export function TraceServiceMap({
  trace,
  onSelectSpan,
}: {
  trace: TraceData;
  // Leaves the map for the waterfall with this span selected.
  onSelectSpan: (span: SpanData) => void;
}) {
  const { edges, loading, error, retry } = useTraceServiceMap(trace.traceId, trace.spanCount);
  const spansByService = new Map<string, SpanData[]>();
  for (const span of trace.spans) {
    if (!span.serviceName) continue;
    const spans = spansByService.get(span.serviceName);
    if (spans) spans.push(span);
    else spansByService.set(span.serviceName, [span]);
  }
  const byId = new Map(trace.spans.map((span) => [span.spanId, span]));
  // Whether a span is one this edge read: operations of one name can belong
  // to calls of several targets.
  const isCallOf = (span: SpanData, edge: ServiceMapEdge) => {
    const { target } = edge;
    if (target.kind !== "SERVICE") {
      return Object.entries(target.attributes).every(
        ([key, value]) => span.attributes[key] === value,
      );
    }
    if (span.serviceName === edge.source) {
      return trace.spans.some(
        (child) => child.parentSpanId === span.spanId && child.serviceName === target.name,
      );
    }
    // Read from the callee: called by its parent, or through a span link.
    return byId.get(span.parentSpanId)?.serviceName === edge.source || span.linkCount > 0;
  };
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
        const span = first(
          trace.spans.filter(
            (candidate) =>
              candidate.serviceName === operation.spanService &&
              candidate.kind === operation.spanKind &&
              candidate.name === operation.name &&
              isCallOf(candidate, edge),
          ),
        );
        // The read span of a linked call lies in the other trace.
        return span && (() => onSelectSpan(span));
      }}
    />
  );
}
