import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { curveCatmullRom } from "@visx/curve";
import { LinePath } from "@visx/shape";
import { Fullscreen, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  LABEL_CHAR_WIDTH,
  LABEL_HEIGHT,
  MAX_ZOOM,
  NODE_LABEL_CHARS,
  mapFrame,
  panMapView,
  truncateLabel,
  viewBoxOf,
  zoomMapView,
  type MapBox,
  type MapView,
  type PlacedLink,
  type PlacedNode,
  type ServiceMapLayout,
} from "@/lib/service-map";

type LinkTone = "selected" | "error" | "default";

const linkStroke: Record<LinkTone, string> = {
  selected: "stroke-trace",
  error: "stroke-destructive",
  default: "stroke-muted-foreground",
};
const linkFill: Record<LinkTone, string> = {
  selected: "fill-trace",
  error: "fill-destructive",
  default: "fill-muted-foreground",
};
const TONES = ["default", "error", "selected"] as const;

function linkTone(link: PlacedLink, selected: boolean): LinkTone {
  return selected ? "selected" : link.edge.errors > 0 ? "error" : "default";
}

// An SVG group that acts as a button: the marks of a graph have no HTML
// control to borrow, so the keyboard contract is spelled out once here.
function Mark({
  label,
  pressed,
  onPress,
  children,
  ...position
}: {
  label: string;
  pressed?: boolean;
  onPress: () => void;
  children: ReactNode;
  transform: string;
}) {
  return (
    <g
      {...position}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onPress}
      onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onPress();
      }}
      className="group cursor-pointer outline-none"
    >
      {children}
    </g>
  );
}

const ZOOM_STEP = 1.5;
const WHEEL_LINE = 16;
const WHEEL_PAGE = 800;
// A pointer that travels less than this is a press, not a drag.
const DRAG_THRESHOLD = 4;

function screenToMap(svg: SVGSVGElement, clientX: number, clientY: number) {
  const matrix = svg.getScreenCTM?.();
  if (!matrix) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  return { scale: matrix.a, x: point.x, y: point.y };
}

// Wheel to zoom about the cursor, drag to pan. The view is null until the
// user moves it, so an untouched map keeps showing all of itself as it grows.
function useMapView(frame: MapBox) {
  const [view, setView] = useState<MapView | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  // Set by a drag so the click that ends it does not press a mark.
  const dragged = useRef(false);
  const { x, y, width, height } = frame;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // Attached by hand: React's wheel listener is passive and cannot keep
    // the page from scrolling under the map.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = screenToMap(svg, event.clientX, event.clientY);
      const frame = { x, y, width, height };
      const center = { x: x + width / 2, y: y + height / 2 };
      // A wheel may report lines or pages rather than pixels.
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? WHEEL_LINE
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? svg.clientHeight || WHEEL_PAGE
            : 1;
      const factor = Math.exp(-event.deltaY * unit * 0.002);
      setView((current) => zoomMapView(current, frame, at ?? center, factor));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [x, y, width, height]);

  const endDrag = (event: PointerEvent<SVGSVGElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  const box = viewBoxOf(frame, view);
  const zoomBy = (factor: number) =>
    setView((current) => {
      const shown = viewBoxOf(frame, current);
      const center = { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
      return zoomMapView(current, frame, center, factor);
    });

  return {
    svgRef,
    box,
    zoomed: box.width < frame.width,
    // The view's own figure: derived from the box it would round below the cap.
    closest: (view?.zoom ?? 1) >= MAX_ZOOM,
    zoomIn: () => zoomBy(ZOOM_STEP),
    zoomOut: () => zoomBy(1 / ZOOM_STEP),
    reset: () => setView(null),
    handlers: {
      onPointerDown: (event: PointerEvent<SVGSVGElement>) => {
        // A second finger does not take the pan over from the first; a new
        // first one replaces a drag whose release never arrived.
        if (drag.current && !event.isPrimary) return;
        dragged.current = false;
        if (event.button !== 0) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      },
      onPointerMove: (event: PointerEvent<SVGSVGElement>) => {
        const from = drag.current;
        if (!from || from.id !== event.pointerId) return;
        // The button was released where no pointerup reached the map.
        if (event.buttons === 0) {
          drag.current = null;
          return;
        }
        const dx = event.clientX - from.x;
        const dy = event.clientY - from.y;
        if (!from.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        if (!from.moved) event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { id: from.id, x: event.clientX, y: event.clientY, moved: true };
        dragged.current = true;
        const scale = screenToMap(event.currentTarget, 0, 0)?.scale ?? 1;
        setView((current) => panMapView(current, frame, -dx / scale, -dy / scale));
      },
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onClickCapture: (event: { stopPropagation: () => void }) => {
        if (!dragged.current) return;
        dragged.current = false;
        event.stopPropagation();
      },
    },
  };
}

// An icon alone does not say what it does, so each control names itself on
// hover and focus.
function MapControl({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={label}
            disabled={disabled}
            onClick={onPress}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function ServiceMapGraph({
  layout,
  label,
  selectedLinkId,
  onSelectLink,
  nodeDetail,
  onOpenNode,
  linkLabel,
}: {
  layout: ServiceMapLayout;
  // Names the graph for assistive technology.
  label: string;
  selectedLinkId: string | null;
  onSelectLink: (id: string | null) => void;
  nodeDetail: (node: PlacedNode) => string;
  // Returns nothing for a node that leads nowhere.
  onOpenNode?: (node: PlacedNode) => (() => void) | undefined;
  linkLabel: (link: PlacedLink) => string;
}) {
  const names = new Map(layout.nodes.map((node) => [node.id, node.label]));
  const { svgRef, box, zoomed, closest, zoomIn, zoomOut, reset, handlers } = useMapView(
    mapFrame(layout),
  );
  return (
    <div className="relative min-h-0 flex-1">
      <svg
        ref={svgRef}
        role="group"
        aria-label={label}
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        // Fills its box whatever the map's size, so nothing around it moves
        // when the map loads or changes.
        className="absolute inset-0 size-full cursor-grab touch-none select-none active:cursor-grabbing"
        {...handlers}
      >
        <defs>
          {TONES.map((tone) => (
            <marker
              key={tone}
              id={`service-map-arrow-${tone}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 10 5 0 10z" className={linkFill[tone]} />
            </marker>
          ))}
        </defs>
        {layout.links.map((link) => {
          const tone = linkTone(link, link.id === selectedLinkId);
          return (
            <LinePath
              key={link.id}
              data={link.points}
              x={(point) => point.x}
              y={(point) => point.y}
              curve={curveCatmullRom}
              fill="none"
              strokeWidth={tone === "selected" ? 2 : 1.5}
              strokeDasharray={link.edge.async ? "6 5" : undefined}
              markerEnd={`url(#service-map-arrow-${tone})`}
              className={linkStroke[tone]}
            />
          );
        })}
        {layout.nodes.map((node) => {
          const open = onOpenNode?.(node);
          const detail = nodeDetail(node);
          const name = truncateLabel(node.label, NODE_LABEL_CHARS);
          const marks = (
            <>
              {name !== node.label && <title>{node.label}</title>}
              <rect
                width={node.width}
                height={node.height}
                rx={8}
                strokeDasharray={node.kind === "SERVICE" ? undefined : "5 4"}
                // A service is a raised surface in both themes; a system that
                // sends no spans is an outline, so the services lead.
                className={cn(
                  node.kind === "SERVICE"
                    ? "fill-muted stroke-border"
                    : "fill-card stroke-muted-foreground",
                  open && "group-hover:stroke-muted-foreground group-focus-visible:stroke-ring",
                )}
              />
              <text x={12} y={20} className="fill-foreground font-mono text-xs font-semibold">
                {name}
              </text>
              <text x={12} y={37} className="fill-muted-foreground text-xs">
                {detail}
              </text>
            </>
          );
          const transform = `translate(${node.x} ${node.y})`;
          return open ? (
            <Mark
              key={node.id}
              transform={transform}
              label={`${node.label}, ${detail}`}
              onPress={open}
            >
              {marks}
            </Mark>
          ) : (
            <g key={node.id} transform={transform}>
              {marks}
            </g>
          );
        })}
        {layout.links.map((link) => {
          const selected = link.id === selectedLinkId;
          const text = linkLabel(link);
          // As wide as its text, so the line shows up to the figure.
          const width = text.length * LABEL_CHAR_WIDTH + 12;
          return (
            <Mark
              key={link.id}
              transform={`translate(${link.labelX - width / 2} ${link.labelY - LABEL_HEIGHT / 2})`}
              label={`${names.get(link.source)} to ${names.get(link.target)}: ${text}`}
              pressed={selected}
              onPress={() => onSelectLink(selected ? null : link.id)}
            >
              <rect
                width={width}
                height={LABEL_HEIGHT}
                rx={6}
                className={cn(
                  "stroke-transparent group-hover:fill-muted group-focus-visible:stroke-ring",
                  selected ? "fill-muted" : "fill-card",
                )}
              />
              <text
                x={width / 2}
                y={LABEL_HEIGHT / 2}
                textAnchor="middle"
                dominantBaseline="central"
                className={cn("font-mono text-xs", linkFill[linkTone(link, selected)])}
              >
                {text}
              </text>
            </Mark>
          );
        })}
      </svg>
      <ButtonGroup className="absolute top-2 right-2">
        <MapControl label="Zoom in" disabled={closest} onPress={zoomIn}>
          <ZoomIn />
        </MapControl>
        <MapControl label="Zoom out" disabled={!zoomed} onPress={zoomOut}>
          <ZoomOut />
        </MapControl>
        <MapControl label="Fit to view" onPress={reset}>
          <Fullscreen />
        </MapControl>
      </ButtonGroup>
    </div>
  );
}

export function ServiceMapLegend({ remote, async }: { remote: boolean; async: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted-foreground">
      <li className="flex items-center gap-2">
        <span className="h-3 w-5 rounded-sm border border-border bg-muted" aria-hidden="true" />
        Service
      </li>
      {remote && (
        <li className="flex items-center gap-2">
          <span
            className="h-3 w-5 rounded-sm border border-dashed border-muted-foreground bg-card"
            aria-hidden="true"
          />
          Called system that sends no spans
        </li>
      )}
      {async && (
        <li className="flex items-center gap-2">
          <span className="w-6 border-t border-dashed border-muted-foreground" aria-hidden="true" />
          Asynchronous call
        </li>
      )}
      <li className="flex items-center gap-2">
        <span className="w-6 border-t border-destructive" aria-hidden="true" />
        Calls with errors
      </li>
    </ul>
  );
}
