import { ServiceMapView } from "@/components/service-map/service-map-view";
import { REMOTE_KIND_LABELS } from "@/components/service-map/service-map-format";
import { EmptyMatches } from "@/components/common/empty-state";
import { useTraceServiceMap } from "@/hooks/use-service-map";
import { buildServiceMap } from "@/lib/service-map";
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
      empty={<EmptyMatches label="services" />}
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
        const span = first(
          trace.spans.filter(
            (candidate) =>
              candidate.serviceName === operation.spanService &&
              candidate.kind === operation.spanKind &&
              candidate.name === operation.name,
          ),
        );
        // The read span of a linked call lies in the other trace.
        return span && (() => onSelectSpan(span));
      }}
    />
  );
}
