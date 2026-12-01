import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  layoutServiceMap,
  type PlacedLink,
  type PlacedNode,
  type ServiceMapGraph as Graph,
  type ServiceMapOperation,
} from "@/lib/service-map";
import { cn } from "@/lib/utils";
import { ServiceMapEdgeDetail } from "./service-map-edge-detail";
import { ServiceMapGraph, ServiceMapLegend } from "./service-map-graph";

// The canvas takes the room it is given, with a floor for hosts that give it
// none; its size never depends on the map inside.
const CANVAS = "flex min-h-80 min-w-0 flex-1";

// The canvas, its legend, and the detail of the selected call. Used by the
// services page and by a single trace, which differ in what a node and a
// label say and where a click leads.
export function ServiceMapView({
  graph,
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
  label: string;
  loading: boolean;
  error: boolean;
  retry: () => void;
  // Shown when there is nothing to draw.
  empty: ReactNode;
  nodeDetail: (node: PlacedNode) => string;
  onOpenNode?: (node: PlacedNode) => (() => void) | undefined;
  linkLabel: (link: PlacedLink) => string;
  onOpenOperation?: (operation: ServiceMapOperation) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (error) {
    return (
      <div role="alert" className="flex items-center gap-3 p-4 text-sm">
        <span className="text-destructive">Could not load the service map.</span>
        <Button variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }
  if (!graph) {
    return loading ? (
      // As large as the map it stands in for, so the map replaces it in place.
      <div className={cn(CANVAS, "p-4")} aria-busy="true">
        <Skeleton className="size-full" />
      </div>
    ) : null;
  }
  if (graph.nodes.length === 0) return <>{empty}</>;

  const layout = layoutServiceMap(graph);
  // A selected call can leave the window while its panel is open.
  const selected = layout.links.find((link) => link.id === selectedId) ?? null;
  const name = (id: string) => layout.nodes.find((node) => node.id === id)?.label ?? "";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        <div className={CANVAS}>
          <ServiceMapGraph
            layout={layout}
            label={label}
            selectedLinkId={selected?.id ?? null}
            onSelectLink={setSelectedId}
            nodeDetail={nodeDetail}
            onOpenNode={onOpenNode}
            linkLabel={linkLabel}
          />
        </div>
        {selected && (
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
