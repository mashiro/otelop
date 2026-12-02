import { describe, expect, it } from "vite-plus/test";
import { makeServiceMapEdge, makeSpan } from "@/test/factories";
import { earliestSpan, operationSpan } from "./trace-call-span";

const get = { name: "GET", spanService: "a", spanKind: "Client" };
const address = makeServiceMapEdge("a", {
  kind: "ADDRESS",
  name: "api.example.com",
  attributes: { "server.address": "api.example.com" },
});
const client = (spanId: string, overrides: Parameters<typeof makeSpan>[0] = {}) =>
  makeSpan({
    spanId,
    name: "GET",
    kind: "Client",
    serviceName: "a",
    attributes: { "server.address": "api.example.com" },
    ...overrides,
  });
const later = { startTime: "2024-01-01T00:00:00.5Z" };

describe("operationSpan", () => {
  it("passes over a span of the same name that another service answered", () => {
    const spans = [
      client("answered"),
      makeSpan({ spanId: "b", parentSpanId: "answered", kind: "Server", serviceName: "b" }),
      client("unanswered", later),
    ];
    expect(operationSpan(spans, address, get)?.spanId).toBe("unanswered");
    expect(operationSpan(spans, makeServiceMapEdge("a", { name: "b" }), get)?.spanId).toBe(
      "answered",
    );
  });

  it("passes over a wrapper, a self-call, and the request that carries a database call", () => {
    const database = makeServiceMapEdge("a", {
      kind: "DATABASE",
      name: "elasticsearch",
      attributes: { "db.system.name": "elasticsearch" },
    });
    const spans = [
      client("wrapper"),
      client("wrapped", { parentSpanId: "wrapper", ...later }),
      client("self", { startTime: "2024-01-01T00:00:00.1Z" }),
      makeSpan({ spanId: "own", parentSpanId: "self", kind: "Server", serviceName: "a" }),
      client("search", { attributes: { "db.system.name": "elasticsearch" } }),
      client("carrier", { parentSpanId: "search" }),
    ];
    expect(operationSpan(spans, address, get)?.spanId).toBe("wrapped");
    expect(operationSpan(spans, database, get)?.spanId).toBe("search");
  });

  it("follows the map on which span of a nest is the call", () => {
    const spans = [
      // Names a database but calls nothing out: its child is the call.
      makeSpan({
        spanId: "internal",
        kind: "Internal",
        serviceName: "a",
        attributes: { "db.system.name": "postgresql" },
      }),
      client("under-internal", { parentSpanId: "internal", ...later }),
      // Wraps a call to another service made through a span of any kind.
      client("wrapper"),
      makeSpan({ spanId: "step", parentSpanId: "wrapper", kind: "Internal", serviceName: "a" }),
      makeSpan({ spanId: "b", parentSpanId: "step", kind: "Server", serviceName: "b" }),
    ];
    expect(operationSpan(spans, address, get)?.spanId).toBe("under-internal");
  });

  it("reads a callee's span only for a call its caller's span was not read for", () => {
    const serve = { name: "GET /x", spanService: "b", spanKind: "Server" };
    const spans = [
      client("client"),
      makeSpan({
        spanId: "by-client",
        parentSpanId: "client",
        name: "GET /x",
        kind: "Server",
        serviceName: "b",
      }),
      makeSpan({ spanId: "internal", kind: "Internal", serviceName: "a" }),
      makeSpan({
        spanId: "by-internal",
        parentSpanId: "internal",
        name: "GET /x",
        kind: "Server",
        serviceName: "b",
        ...later,
      }),
    ];
    expect(operationSpan(spans, makeServiceMapEdge("a", { name: "b" }), serve)?.spanId).toBe(
      "by-internal",
    );
  });

  it("reads an attribute that is not a string as the map does", () => {
    const redis = makeServiceMapEdge("a", {
      kind: "DATABASE",
      name: "redis",
      attributes: { "db.system.name": "redis", "db.namespace": "0" },
    });
    const spans = [client("db", { attributes: { "db.system.name": "redis", "db.namespace": 0 } })];
    expect(operationSpan(spans, redis, get)?.spanId).toBe("db");
  });

  it("finds nothing for a span that lies in another trace", () => {
    expect(operationSpan([], address, get)).toBeUndefined();
    expect(earliestSpan([])).toBeUndefined();
  });
});
