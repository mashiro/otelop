import type { KeyboardEvent, ReactNode } from "react";
import { curveCatmullRom } from "@visx/curve";
import { LinePath } from "@visx/shape";
import { cn } from "@/lib/utils";
import {
  LABEL_CHAR_WIDTH,
  LABEL_HEIGHT,
  LABEL_WIDTH,
  NODE_LABEL_CHARS,
  truncateLabel,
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
  return (
    <svg
      role="group"
      aria-label={label}
      width={layout.width}
      height={layout.height}
      className="mx-auto shrink-0"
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
        // Only as wide as its text, so the line shows up to the figure.
        const width = Math.min(LABEL_WIDTH, text.length * LABEL_CHAR_WIDTH + 12);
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
