import type { SpanData } from "@/types/telemetry";
import type { ServiceMapEdge, ServiceMapOperation } from "./service-map";

// Which remote system a span names and by which attributes, in the order the
// map reads them: a database, else a messaging system, else an address.
function remoteTargetOf(span: SpanData) {
  if (text(span, "db.system.name")) {
    return { kind: "DATABASE", keys: ["db.system.name", "db.namespace"] } as const;
  }
  if (text(span, "messaging.system.name")) {
    return {
      kind: "MESSAGING",
      keys: ["messaging.system.name", "messaging.destination.name"],
    } as const;
  }
  return text(span, "server.address")
    ? ({ kind: "ADDRESS", keys: ["server.address"] } as const)
    : null;
}

// As the map reads an attribute: any scalar as its text, nothing when empty.
function text(span: SpanData, key: string): string | undefined {
  const value = span.attributes[key];
  const scalar =
    typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  return scalar ? String(value) || undefined : undefined;
}

const callsOut = (span: SpanData) => span.kind === "Client" || span.kind === "Producer";

// The span of a trace that an operation of one of its map's edges was read
// from: the earliest one, as a place to start. Operations of one name can
// belong to calls of several targets and to a synchronous and an asynchronous
// edge between one pair, so the span has to be a call of this edge. Undefined
// when the span lies in another trace, as for a call known through a link.
export function operationSpan(
  spans: readonly SpanData[],
  edge: ServiceMapEdge,
  operation: Pick<ServiceMapOperation, "name" | "spanService" | "spanKind">,
): SpanData | undefined {
  return operationSpanFinder(spans)(edge, operation);
}

// Indexes the spans once for every operation of a panel.
export function operationSpanFinder(spans: readonly SpanData[]) {
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const children = new Map<string, SpanData[]>();
  for (const span of spans) {
    const siblings = children.get(span.parentSpanId);
    if (siblings) siblings.push(span);
    else children.set(span.parentSpanId, [span]);
  }
  const childrenOf = (span: SpanData) => children.get(span.spanId) ?? [];
  const parentOf = (span: SpanData) => byId.get(span.parentSpanId);
  const callsAnotherService = (span: SpanData) =>
    childrenOf(span).some((child) => child.serviceName && child.serviceName !== span.serviceName);
  // The request that carries a database or messaging call names only the
  // address; the span around it is the call.
  const carries = (span: SpanData) => {
    const parent = parentOf(span);
    const around =
      parent &&
      callsOut(parent) &&
      parent.serviceName === span.serviceName &&
      remoteTargetOf(parent);
    return remoteTargetOf(span)?.kind === "ADDRESS" && !!around && around.kind !== "ADDRESS";
  };
  const isRemoteCall = (span: SpanData) =>
    callsOut(span) && !!remoteTargetOf(span) && !carries(span);

  return (
    edge: ServiceMapEdge,
    operation: Pick<ServiceMapOperation, "name" | "spanService" | "spanKind">,
  ): SpanData | undefined => {
    const { target } = edge;
    const isCall = (span: SpanData) => {
      if (target.kind !== "SERVICE") {
        const named = remoteTargetOf(span);
        return (
          named?.kind === target.kind &&
          named.keys.every((key) => text(span, key) === (target.attributes[key] || undefined)) &&
          !carries(span) &&
          !callsAnotherService(span) &&
          // Neither a wrapper around the call its child makes, nor a call the
          // service makes to itself.
          !childrenOf(span).some(
            (child) =>
              isRemoteCall(child) ||
              callsAnotherService(child) ||
              (child.serviceName === span.serviceName &&
                (child.kind === "Server" || child.kind === "Consumer")),
          )
        );
      }
      if (span.serviceName === edge.source) {
        const answers = childrenOf(span).filter((child) => child.serviceName === target.name);
        const async =
          span.kind === "Producer" || answers.some((child) => child.kind === "Consumer");
        return answers.length > 0 && async === edge.async;
      }
      // Read from the callee only when the caller's span was not: a client
      // or producer span carries the call's figures itself.
      const parent = parentOf(span);
      return (
        parent?.serviceName === edge.source &&
        !callsOut(parent) &&
        (span.kind === "Consumer") === edge.async
      );
    };
    // A span link does not say here which service it points at, so a linking
    // span stands in for a call only when no parent-child call matches.
    const isLinkedCall = (span: SpanData) =>
      edge.async &&
      target.kind === "SERVICE" &&
      span.serviceName === target.name &&
      span.linkCount > 0 &&
      parentOf(span)?.serviceName !== edge.source;

    const named = spans.filter(
      (span) =>
        span.serviceName === operation.spanService &&
        span.kind === operation.spanKind &&
        span.name === operation.name,
    );
    return earliestSpan(named.filter(isCall)) ?? earliestSpan(named.filter(isLinkedCall));
  };
}

export function earliestSpan(spans: readonly SpanData[] | undefined): SpanData | undefined {
  return spans?.length
    ? spans.reduce((earliest, span) =>
        span.startEpochNs < earliest.startEpochNs ? span : earliest,
      )
    : undefined;
}
