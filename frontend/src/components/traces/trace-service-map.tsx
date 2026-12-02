import { ServiceMapView } from "@/components/service-map/service-map-view";
import { REMOTE_KIND_LABELS } from "@/components/service-map/service-map-format";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { useTraceServiceMap } from "@/hooks/use-service-map";
import { buildServiceMap } from "@/lib/service-map";
import { earliestSpan, operationSpan } from "@/lib/trace-call-span";
import type { SpanData, TraceData } from "@/types/telemetry";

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
  // Until every span is here, a service without one may only be waiting.
  const spansLoaded = trace.spans.length >= trace.spanCount;
  return (
    <ServiceMapView
      // The spans bring the nodes: without them a trace of one service
      // would be told it has none.
      graph={spansLoaded && edges ? buildServiceMap(edges, [...spansByService.keys()]) : undefined}
      label="Trace service map"
      loading={loading || !spansLoaded}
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
        if (count) return `${count} ${count === 1 ? "span" : "spans"}`;
        // A service known only through a span link has its spans elsewhere.
        return "Linked trace";
      }}
      onOpenNode={(node) => {
        const span =
          node.kind === "SERVICE" ? earliestSpan(spansByService.get(node.label)) : undefined;
        return span && (() => onSelectSpan(span));
      }}
      linkLabel={({ edge }) =>
        edge.errors > 0 ? `×${edge.calls} · ${edge.errors} err` : `×${edge.calls}`
      }
      onOpenOperation={(edge, operation) => {
        const span = operationSpan(trace.spans, edge, operation);
        return span && (() => onSelectSpan(span));
      }}
    />
  );
}
