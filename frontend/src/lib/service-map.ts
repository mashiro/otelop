import { Graph, layout } from "@dagrejs/dagre";
import type { ServiceMapTargetKind, ServiceMapEdgeFieldsFragment } from "@/gql/graphql";
import type { TraceFilter } from "./apm-catalog";

export type ServiceMapEdge = ServiceMapEdgeFieldsFragment;
export type ServiceMapOperation = ServiceMapEdge["operations"][number];

export interface ServiceMapNode {
  id: string;
  kind: ServiceMapTargetKind;
  label: string;
}

export interface ServiceMapLink {
  id: string;
  source: string;
  target: string;
  edge: ServiceMapEdge;
}

export interface ServiceMapGraph {
  nodes: ServiceMapNode[];
  links: ServiceMapLink[];
}

const NAMING_ATTRIBUTE: Record<ServiceMapTargetKind, string | undefined> = {
  SERVICE: undefined,
  DATABASE: "db.system.name",
  MESSAGING: "messaging.system.name",
  ADDRESS: "server.address",
};

// The name, then what narrows it (namespace, destination). Only the naming
// attribute is left out: a namespace spelled like the system is still shown,
// or two targets would read the same.
function targetLabel(target: ServiceMapEdge["target"]): string {
  const rest = Object.entries(target.attributes)
    .filter(([key]) => key !== NAMING_ATTRIBUTE[target.kind])
    .map(([, value]) => value)
    .filter((value): value is string => typeof value === "string");
  return [target.name, ...rest].join(" · ");
}

// Every attribute takes part, named: a namespace that repeats the system's
// name is still a different target from no namespace at all.
function targetId(target: ServiceMapEdge["target"]): string {
  const attributes = Object.entries(target.attributes)
    .map(([key, value]) => `${key}=${String(value)}`)
    .toSorted();
  // The kind is part of the identity: an address may spell a service's name.
  return [target.kind, target.name, ...attributes].join(":");
}

// Services that made no call in the window still get a node, so the map
// accounts for every row of the services list.
export function buildServiceMap(
  edges: readonly ServiceMapEdge[],
  services: readonly string[],
): ServiceMapGraph {
  const nodes = new Map<string, ServiceMapNode>();
  const node = (target: ServiceMapEdge["target"]) => {
    const id = targetId(target);
    if (!nodes.has(id)) nodes.set(id, { id, kind: target.kind, label: targetLabel(target) });
    return id;
  };
  const service = (name: string) => node({ kind: "SERVICE", name, attributes: {} });
  for (const name of services) service(name);
  const links = edges.map((edge): ServiceMapLink => {
    const source = service(edge.source);
    const target = node(edge.target);
    return { id: [source, target, edge.async ? "async" : "sync"].join("→"), source, target, edge };
  });
  return { nodes: [...nodes.values()], links };
}

// A match keeps the other end of its calls too: a service alone says little.
export function matchServiceMap(graph: ServiceMapGraph, query: string): ServiceMapGraph {
  const needle = query.trim().toLowerCase();
  if (!needle) return graph;
  const matched = new Set(
    graph.nodes.filter((node) => node.label.toLowerCase().includes(needle)).map((node) => node.id),
  );
  const links = graph.links.filter((link) => matched.has(link.source) || matched.has(link.target));
  const kept = new Set([...matched, ...links.flatMap((link) => [link.source, link.target])]);
  return { nodes: graph.nodes.filter((node) => kept.has(node.id)), links };
}

// x and y are the top-left corner, as SVG places a rect; dagre gives centers.
export interface PlacedNode extends ServiceMapNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedLink extends ServiceMapLink {
  points: { x: number; y: number }[];
  labelX: number;
  labelY: number;
}

export interface ServiceMapLayout {
  width: number;
  height: number;
  nodes: PlacedNode[];
  links: PlacedLink[];
}

export const NODE_WIDTH = 192;
export const NODE_HEIGHT = 48;
// Names and figures are set in the monospace face at 12px, so a fit is a
// character count rather than a measurement.
export const LABEL_CHAR_WIDTH = 7.2;
export const NODE_LABEL_CHARS = 23;
export const LABEL_HEIGHT = 24;
// What the layout sets aside for a label. Less than the label can take: most
// figures are short, and a rank of labels as wide as the widest would spread
// the map until its text is too small to read.
const LABEL_SLOT = { width: 64, height: 16 };

export function layoutServiceMap(graph: ServiceMapGraph): ServiceMapLayout {
  // A multigraph: one pair of services can have both a synchronous and an
  // asynchronous edge.
  const dagre = new Graph({ multigraph: true });
  dagre.setGraph({
    rankdir: "LR",
    nodesep: 12,
    edgesep: 4,
    ranksep: 56,
    marginx: 16,
    marginy: 16,
  });
  // Inserted in id order: dagre's result depends on it, and the edges arrive
  // most-called first, so a poll would otherwise reshuffle the map.
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const node of graph.nodes.toSorted(byId)) {
    dagre.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const link of graph.links.toSorted(byId)) {
    dagre.setEdge(link.source, link.target, { ...LABEL_SLOT, labelpos: "c" }, link.id);
  }
  layout(dagre);
  const size = dagre.graph();
  return {
    width: size.width ?? 0,
    height: size.height ?? 0,
    nodes: graph.nodes.map((node) => {
      const placed = dagre.node(node.id);
      return {
        ...node,
        x: placed.x - NODE_WIDTH / 2,
        y: placed.y - NODE_HEIGHT / 2,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      };
    }),
    links: graph.links.map((link) => {
      const placed = dagre.edge({ v: link.source, w: link.target, name: link.id });
      return { ...link, points: placed.points ?? [], labelX: placed.x ?? 0, labelY: placed.y ?? 0 };
    }),
  };
}

export interface MapBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Where the canvas looks: how far in, and the point at its center.
export interface MapView {
  zoom: number;
  x: number;
  y: number;
}

// A map smaller than this is shown at its own size rather than enlarged to
// fill the canvas.
const MIN_FRAME = { width: 960, height: 480 };
export const MAX_ZOOM = 8;

// The area the canvas shows when nothing is zoomed: the map, centered.
export function mapFrame(layout: Pick<ServiceMapLayout, "width" | "height">): MapBox {
  const width = Math.max(layout.width, MIN_FRAME.width);
  const height = Math.max(layout.height, MIN_FRAME.height);
  return { x: (layout.width - width) / 2, y: (layout.height - height) / 2, width, height };
}

function clampMapView(view: MapView, frame: MapBox): MapView {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom));
  const within = (center: number, start: number, size: number) => {
    const half = size / zoom / 2;
    return Math.min(start + size - half, Math.max(start + half, center));
  };
  return {
    zoom,
    x: within(view.x, frame.x, frame.width),
    y: within(view.y, frame.y, frame.height),
  };
}

// A view that was never moved is null, so it keeps showing the whole map as
// the map grows.
function resolveMapView(view: MapView | null, frame: MapBox): MapView {
  return clampMapView(
    view ?? { zoom: 1, x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 },
    frame,
  );
}

export function viewBoxOf(frame: MapBox, view: MapView | null): MapBox {
  const { zoom, x, y } = resolveMapView(view, frame);
  const width = frame.width / zoom;
  const height = frame.height / zoom;
  return { x: x - width / 2, y: y - height / 2, width, height };
}

// Zooms by a factor, keeping the given point of the map where it is on screen.
export function zoomMapView(
  view: MapView | null,
  frame: MapBox,
  point: { x: number; y: number },
  factor: number,
): MapView {
  const from = resolveMapView(view, frame);
  const zoom = Math.min(MAX_ZOOM, Math.max(1, from.zoom * factor));
  const keep = from.zoom / zoom;
  return clampMapView(
    { zoom, x: point.x + (from.x - point.x) * keep, y: point.y + (from.y - point.y) * keep },
    frame,
  );
}

// dx and dy are in map units, not screen pixels.
export function panMapView(view: MapView | null, frame: MapBox, dx: number, dy: number): MapView {
  const from = resolveMapView(view, frame);
  return clampMapView({ zoom: from.zoom, x: from.x + dx, y: from.y + dy }, frame);
}

// The span conditions that locate an operation's read spans; the trace list
// is scoped to operation.spanService separately.
export function operationTraceFilters(
  edge: ServiceMapEdge,
  operation: Pick<ServiceMapOperation, "name" | "spanKind">,
): TraceFilter[] {
  const { target } = edge;
  const attributes =
    target.kind === "SERVICE"
      ? []
      : [
          ...Object.entries(target.attributes).filter(([, value]) => value === target.name),
          ...Object.entries(target.attributes).filter(([, value]) => value !== target.name),
        ];
  return [
    { key: "kind", operator: "is", value: operation.spanKind },
    { key: "name", operator: "is", value: operation.name },
    ...attributes.map(([key, value]): TraceFilter => ({
      key: `attributes.${key}`,
      operator: "is",
      value: String(value),
    })),
  ];
}

export function truncateLabel(label: string, chars: number): string {
  return label.length > chars ? `${label.slice(0, chars - 1)}…` : label;
}

// The server counts a call to a system that sends no spans once its span was
// stored for 30 seconds, so a map lacks the calls stored just before it was
// first read. A read that long after the first (and a moment, for the
// request's own time) has them. Only the browser's own clock is compared with
// itself, so a span that arrived late or a clock that is off changes nothing.
const SETTLE_MS = 31_000;
const POLL_MS = 30_000;

// When to read a map again. firstReadAt and readAt are when this map was
// first and last read.
export function mapRefetchMs({
  firstReadAt,
  readAt,
  failed,
  live,
}: {
  firstReadAt: number | undefined;
  readAt: number;
  failed: boolean;
  live: boolean;
}): number | false {
  // Spans keep arriving in a live window; outside one nothing does.
  if (live) return POLL_MS;
  // The view offers a retry; asking again unprompted would not stop.
  if (failed || firstReadAt === undefined) return false;
  const waited = readAt - firstReadAt;
  return waited < SETTLE_MS ? SETTLE_MS - waited : false;
}
