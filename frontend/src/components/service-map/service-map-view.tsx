import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  layoutServiceMap,
  type PlacedLink,
  type PlacedNode,
  type ServiceMapEdge,
  type ServiceMapGraph as Graph,
  type ServiceMapOperation,
} from "@/lib/service-map";
import { cn } from "@/lib/utils";
import { ServiceMapEdgeDetail } from "./service-map-edge-detail";
import { ServiceMapGraph, ServiceMapLegend } from "./service-map-graph";

// The canvas takes the room it is given; its size never depends on the map
// inside. The floor is low enough to leave the selected call its half when
// the two are stacked in a short panel.
const CANVAS = "flex min-h-40 min-w-0 flex-1";

// The canvas, its legend, and the detail of the selected call. Used by the
// services page and by a single trace, which differ in what a node and a
// label say and where a click leads.
export function ServiceMapView({
  graph,
  viewKey,
  shown = true,
  label,
  loading,
  error,
  retry,
  empty,
  nodeDetail,
  onOpenNode,
  linkLabel,
  onOpenOperation,
}: {
  // Undefined until the first response.
  graph: Graph | undefined;
  // Changes when the host draws a different selection of the map: the zoom
  // then starts over, since where it pointed may now be empty.
  viewKey?: string;
  // False while the host keeps the map mounted behind another view.
  shown?: boolean;
  label: string;
  loading: boolean;
  error: boolean;
  retry: () => void;
  empty: ReactNode;
  nodeDetail: (node: PlacedNode) => string;
  onOpenNode?: (node: PlacedNode) => (() => void) | undefined;
  linkLabel: (link: PlacedLink) => string;
  onOpenOperation?: (
    edge: ServiceMapEdge,
    operation: ServiceMapOperation,
  ) => (() => void) | undefined;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A call that a search filtered out does not open again when the search
  // is cleared. Adjusted while rendering, so no frame shows the old panel.
  const [seenViewKey, setSeenViewKey] = useState(viewKey);
  if (seenViewKey !== viewKey) {
    setSeenViewKey(viewKey);
    setSelectedId(null);
  }
  // A failed refresh leaves the last map in place: replacing it would also
  // drop where the user had zoomed to.
  // A call that left the map is forgotten, so its panel does not open by
  // itself when a later poll brings the call back.
  if (selectedId && graph && !graph.links.some((link) => link.id === selectedId)) {
    setSelectedId(null);
  }
  if (error && !graph) {
    return <LoadError message="Could not load the service map." retry={retry} className="p-4" />;
  }
  if (!graph) {
    return loading ? (
      // As large as the map it stands in for, so the map replaces it in place.
      <div className={cn(CANVAS, "p-4")} aria-busy="true">
        <Skeleton className="size-full" />
      </div>
    ) : null;
  }
  const stale = error && (
    <LoadError
      message="Could not refresh the service map. Showing the last result."
      retry={retry}
      className="border-b border-border px-4 py-2"
    />
  );
  if (graph.nodes.length === 0) {
    return (
      <>
        {stale}
        {empty}
      </>
    );
  }

  const layout = layoutServiceMap(graph);
  // A selected call can leave the window while its panel is open.
  const selected = layout.links.find((link) => link.id === selectedId) ?? null;
  const name = (id: string) => layout.nodes.find((node) => node.id === id)?.label ?? "";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {stale}
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className={CANVAS}>
          <ServiceMapGraph
            key={viewKey}
            layout={layout}
            label={label}
            selectedLinkId={selected?.id ?? null}
            onSelectLink={setSelectedId}
            nodeDetail={nodeDetail}
            onOpenNode={onOpenNode}
            linkLabel={linkLabel}
          />
        </div>
        {/* Not behind another view: hidden, it would still answer Escape. */}
        {selected && shown && (
          <ServiceMapEdgeDetail
            link={selected}
            source={name(selected.source)}
            target={name(selected.target)}
            onClose={() => setSelectedId(null)}
            onOpenOperation={onOpenOperation}
          />
        )}
      </div>
      <ServiceMapLegend
        remote={layout.nodes.some((node) => node.kind !== "SERVICE")}
        async={layout.links.some((link) => link.edge.async)}
      />
    </div>
  );
}

function LoadError({
  message,
  retry,
  className,
}: {
  message: string;
  retry: () => void;
  className: string;
}) {
  return (
    <div role="alert" className={cn("flex items-center gap-3 text-sm", className)}>
      <span className="text-destructive">{message}</span>
      <Button variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}
