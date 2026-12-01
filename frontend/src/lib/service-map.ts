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

// The naming attribute first, then what narrows it (namespace, destination).
function targetValues(target: ServiceMapEdge["target"]): string[] {
  const rest = Object.values(target.attributes).filter(
    (value): value is string => typeof value === "string" && value !== target.name,
  );
  return [target.name, ...rest];
}

// Services that made no call in the window still get a node, so the map
// accounts for every row of the services list.
export function buildServiceMap(
  edges: readonly ServiceMapEdge[],
  services: readonly string[],
): ServiceMapGraph {
  const nodes = new Map<string, ServiceMapNode>();
  const node = (kind: ServiceMapTargetKind, values: string[]) => {
    // The kind is part of the identity: an address may spell a service's name.
    const id = [kind, ...values].join(":");
    if (!nodes.has(id)) nodes.set(id, { id, kind, label: values.join(" · ") });
    return id;
  };
  for (const service of services) node("SERVICE", [service]);
  const links = edges.map((edge): ServiceMapLink => {
    const source = node("SERVICE", [edge.source]);
    const target = node(edge.target.kind, targetValues(edge.target));
    return { id: [source, target, edge.async ? "async" : "sync"].join("→"), source, target, edge };
  });
  return { nodes: [...nodes.values()], links };
}

// Nodes whose label contains the query, plus the other end of their calls.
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

export interface PlacedNode extends ServiceMapNode {
  // Top-left corner.
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedLink extends ServiceMapLink {
  points: { x: number; y: number }[];
  // Center of the label.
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
export const LABEL_WIDTH = 96;
export const LABEL_HEIGHT = 24;

export function layoutServiceMap(graph: ServiceMapGraph): ServiceMapLayout {
  // A multigraph: one pair of services can have both a synchronous and an
  // asynchronous edge.
  const dagre = new Graph({ multigraph: true });
  dagre.setGraph({ rankdir: "LR", nodesep: 28, ranksep: 56, marginx: 16, marginy: 16 });
  // Inserted in id order: dagre's result depends on it, and the edges arrive
  // most-called first, so a poll would otherwise reshuffle the map.
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const node of graph.nodes.toSorted(byId)) {
    dagre.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const link of graph.links.toSorted(byId)) {
    dagre.setEdge(
      link.source,
      link.target,
      { width: LABEL_WIDTH, height: LABEL_HEIGHT, labelpos: "c" },
      link.id,
    );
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
