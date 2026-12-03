package storage

import (
	"context"
	"fmt"
	"time"
)

// ServiceMapTargetKind says what a call reached: an instrumented service, or
// a remote system named by the calling span's attributes.
type ServiceMapTargetKind string

const (
	ServiceMapTargetService   ServiceMapTargetKind = "service"
	ServiceMapTargetDatabase  ServiceMapTargetKind = "database"
	ServiceMapTargetMessaging ServiceMapTargetKind = "messaging"
	ServiceMapTargetAddress   ServiceMapTargetKind = "address"
)

// ServiceMapStats aggregates the spans read for a set of calls. Errors counts
// spans with status Error; percentiles are of span duration.
type ServiceMapStats struct {
	Calls  int64
	Errors int64
	P50Ms  float64
	P95Ms  float64
	P99Ms  float64
}

// ServiceMapOperation is the calls of one edge that share a span name.
// SpanService and SpanKind locate the spans the figures were read from.
type ServiceMapOperation struct {
	Name        string
	SpanService string
	SpanKind    string
	ServiceMapStats
}

// ServiceMapEdge is every call from Source to one target. Target holds
// service.name, db.system.name, messaging.system.name, or server.address by
// TargetKind; TargetDetail holds db.namespace or messaging.destination.name.
// Operations are ordered most-called first.
type ServiceMapEdge struct {
	Source       string
	TargetKind   ServiceMapTargetKind
	Target       string
	TargetDetail string
	Async        bool
	ServiceMapStats
	Operations []ServiceMapOperation
}

// serviceMapQuery derives calls from spans in three ways:
//
//   - pairs: a span whose parent belongs to another service. The caller's
//     span carries the figures when it is a CLIENT or PRODUCER span, since it
//     includes the time on the wire; otherwise the callee's span does.
//   - links: a span that links to a span of another service, once per linking
//     span and linked service so a batch is one call. A link to the span's own
//     parent is already a pair, as is any link to the service its parent
//     belongs to, or to a span that calls the linking span's service as a
//     parent. The linked span may lie outside the window.
//   - remote: a CLIENT or PRODUCER span with no child in another service
//     and no span of another service linking to it,
//     named by db.system.name, messaging.system.name, or server.address. A
//     span whose child is itself such a call, or a caller in pairs, is a
//     wrapper (an RPC call around the HTTP request that carries it) and the
//     child is the call. The exception is a child that names only an address
//     under a span of the same service that names a database or messaging
//     system: the child is the request carrying that call, not a call.
//     A span answered by a SERVER or CONSUMER span of its own service is a
//     call the service makes to itself, which the map does not draw.
//     A span stored less than serviceMapSettle ago is not read yet: whether
//     it goes unanswered is not known until the callee had time to export.
//
// Spans without a service.name take no part: the UI has no node for them.
// A span is one row: filterNewSpans keeps a re-sent span out of the table, so
// the joins below need no deduplication.
// The first %s selects the traces to read, the second the spans whose links
// are followed.
const serviceMapQuery = `
WITH scope_traces AS (%s),
-- Both directions matter: consumers outside the scope can answer its producers.
scope_links AS MATERIALIZED (
	SELECT * FROM span_links
	WHERE source_trace_id IN (SELECT trace_id FROM scope_traces)
		OR trace_id IN (SELECT trace_id FROM scope_traces)
),
projected AS NOT MATERIALIZED (
	SELECT
		sp.trace_id, sp.span_id, coalesce(sp.parent_span_id, '') AS parent_span_id, sp.name, coalesce(sp.kind, '') AS kind,
		(epoch_ns(sp.end_ts) - epoch_ns(sp.start_ts)) / 1000000.0 AS duration_ms,
		coalesce(sp.status_code = 'Error', false) AS failed,
		r.service_name AS service,
		coalesce(sp.kind IN ('Client', 'Producer'), false) AS calls_out,
		sp.ingested_at,
		sp.attributes
	FROM spans sp
	JOIN resources r ON r.resource_hash = sp.resource_hash
	-- Bound this shared input before the optimizer factors it into a full-store join.
	WHERE r.service_name <> ''
		AND sp.trace_id IN (SELECT trace_id FROM scope_traces UNION SELECT source_trace_id FROM scope_links)
),
-- Materialized: every later step reads it, and the attribute lookups are the
-- expensive part of the query.
s AS MATERIALIZED (
	SELECT
		q.* EXCLUDE (named),
		nullif(named[1], '') AS db_system, nullif(named[2], '') AS messaging_system, nullif(named[3], '') AS address,
		coalesce(named[4], '') AS db_namespace, coalesce(named[5], '') AS messaging_destination
	FROM (
		SELECT
			p.* EXCLUDE (attributes),
			-- One pass over the attributes for every name a call can carry.
			CASE WHEN calls_out THEN json_extract_string(p.attributes, [
				'/db.system.name', '/messaging.system.name', '/server.address', '/db.namespace', '/messaging.destination.name'
			]) END AS named
		FROM projected p JOIN scope_traces w ON w.trace_id = p.trace_id
	) q
),
holders AS (%s),
pairs AS (
	SELECT
		p.trace_id, p.span_id AS caller_span_id, p.parent_span_id AS caller_parent_span_id,
		p.service AS source, c.service AS target,
		-- Decided over all the spans that answer a read caller, so the edge a
		-- call lands on does not depend on which of them is kept.
		(p.kind = 'Producer' OR CASE WHEN p.calls_out
			THEN bool_or(c.kind = 'Consumer') OVER (PARTITION BY p.trace_id, p.span_id, c.service)
			ELSE c.kind = 'Consumer' END) AS async,
		CASE WHEN p.calls_out THEN p.name ELSE c.name END AS op_name,
		CASE WHEN p.calls_out THEN p.service ELSE c.service END AS op_service,
		CASE WHEN p.calls_out THEN p.kind ELSE c.kind END AS op_kind,
		CASE WHEN p.calls_out THEN p.duration_ms ELSE c.duration_ms END AS duration_ms,
		CASE WHEN p.calls_out THEN p.failed ELSE c.failed END AS failed
	FROM s c
	JOIN s p ON p.trace_id = c.trace_id AND p.span_id = c.parent_span_id
	WHERE c.service <> p.service
	-- A caller span whose figures are read is one call to a service, however
	-- many spans of that service answer it (a message with several consumers).
	QUALIFY NOT p.calls_out OR row_number() OVER (PARTITION BY p.trace_id, p.span_id, c.service ORDER BY c.span_id) = 1
),
-- Not limited to the scope: a link reaches into other traces, and what the
-- span at its other end is must not depend on where the window falls.
owners AS (
	SELECT sp.trace_id, sp.span_id, coalesce(sp.parent_span_id, '') AS parent_span_id, r.service_name
	FROM spans sp JOIN resources r ON r.resource_hash = sp.resource_hash
	WHERE sp.trace_id IN (SELECT trace_id FROM scope_links UNION SELECT source_trace_id FROM scope_links)
),
links AS (
	SELECT DISTINCT
		h.trace_id, h.span_id, t.service_name AS source, h.service AS target,
		h.name AS op_name, h.kind AS op_kind, h.duration_ms, h.failed
	FROM holders h
	JOIN scope_links l ON l.source_trace_id = h.trace_id AND l.source_span_id = h.span_id
	JOIN owners t ON t.trace_id = l.trace_id AND t.span_id = l.span_id
	LEFT JOIN owners hp ON hp.trace_id = h.trace_id AND hp.span_id = h.parent_span_id
	-- The linked span already calls this service as a parent: a span deeper
	-- in the callee that links back to it is the same call.
	ANTI JOIN owners answered ON answered.trace_id = l.trace_id AND answered.parent_span_id = l.span_id AND answered.service_name = h.service
	WHERE t.service_name <> '' AND t.service_name <> h.service
		-- A span whose parent belongs to the linked service is that service's
		-- call already, as a pair: its links there are not further calls.
		AND hp.service_name IS DISTINCT FROM t.service_name
		-- A span of another trace is here for its links into the scope only;
		-- its other links are calls of traces the scope does not cover.
		AND (NOT h.outside OR l.trace_id IN (SELECT trace_id FROM scope_traces))
),
-- The request that carries a database or messaging call: it names only the
-- address, and the span around it says what was called.
carriers AS (
	SELECT c.trace_id, c.span_id
	FROM s c
	JOIN s p ON p.trace_id = c.trace_id AND p.span_id = c.parent_span_id AND p.service = c.service
	WHERE c.address IS NOT NULL AND coalesce(c.db_system, c.messaging_system) IS NULL
		AND coalesce(p.db_system, p.messaging_system) IS NOT NULL
),
named AS (
	SELECT c.*
	FROM s c
	ANTI JOIN carriers k ON k.trace_id = c.trace_id AND k.span_id = c.span_id
	WHERE coalesce(c.db_system, c.messaging_system, c.address) IS NOT NULL
),
-- A span that a span of another service links to: its message ends at that
-- service, which sends spans, not at the broker it names.
linked AS (
	SELECT DISTINCT c.trace_id, c.span_id
	FROM named c
	JOIN scope_links l ON l.trace_id = c.trace_id AND l.span_id = c.span_id
	JOIN owners o ON o.trace_id = l.source_trace_id AND o.span_id = l.source_span_id
	WHERE o.service_name <> '' AND o.service_name <> c.service
),
-- A call a service makes to itself (between replicas): the callee's spans
-- are here, so its address is not a system that sends none, and the map
-- draws no edge from a node to itself.
self_calls AS (
	SELECT DISTINCT p.trace_id, p.span_id
	FROM named p
	JOIN s c ON c.trace_id = p.trace_id AND c.parent_span_id = p.span_id AND c.service = p.service
	WHERE c.kind IN ('Server', 'Consumer')
),
-- Parents of a call: read off the rows already at hand rather than joined.
wrappers AS (
	SELECT trace_id, caller_parent_span_id AS span_id FROM pairs
	UNION ALL
	SELECT trace_id, parent_span_id FROM named
),
remote AS (
	SELECT c.service, c.name, c.kind, c.duration_ms, c.failed, c.db_system, c.messaging_system, c.address, c.db_namespace, c.messaging_destination
	FROM named c
	ANTI JOIN pairs p ON p.trace_id = c.trace_id AND p.caller_span_id = c.span_id
	ANTI JOIN wrappers w ON w.trace_id = c.trace_id AND w.span_id = c.span_id
	ANTI JOIN self_calls o ON o.trace_id = c.trace_id AND o.span_id = c.span_id
	ANTI JOIN linked k ON k.trace_id = c.trace_id AND k.span_id = c.span_id
	-- Until then a callee's spans may still be on their way, and the call
	-- would show as a system that sends none.
	WHERE c.ingested_at <= make_timestamp_ns(?)
),
calls AS (
	SELECT source, 'service' AS target_kind, target, '' AS target_detail, async, op_name, op_service, op_kind, duration_ms, failed FROM pairs
	UNION ALL
	SELECT source, 'service', target, '', true, op_name, target, op_kind, duration_ms, failed FROM links
	UNION ALL
	SELECT
		service,
		CASE WHEN db_system IS NOT NULL THEN 'database' WHEN messaging_system IS NOT NULL THEN 'messaging' ELSE 'address' END,
		coalesce(db_system, messaging_system, address),
		CASE WHEN db_system IS NOT NULL THEN db_namespace WHEN messaging_system IS NOT NULL THEN messaging_destination ELSE '' END,
		kind = 'Producer', name, service, kind, duration_ms, failed
	FROM remote
)
SELECT
	source, target_kind, target, target_detail, async,
	GROUPING(op_name) = 0 AS is_operation,
	coalesce(op_name, ''), coalesce(op_service, ''), coalesce(op_kind, ''),
	count(*), count(*) FILTER (WHERE failed),
	quantile_cont(duration_ms, 0.5), quantile_cont(duration_ms, 0.95), quantile_cont(duration_ms, 0.99)
FROM calls
WHERE ? = '' OR source = ? OR (target_kind = 'service' AND target = ?)
GROUP BY GROUPING SETS (
	(source, target_kind, target, target_detail, async),
	(source, target_kind, target, target_detail, async, op_name, op_service, op_kind)
)
ORDER BY is_operation, count(*) DESC, source, target_kind, target, target_detail, async, 7, 8, 9
`

// serviceMapSettle is how long a calling span waits for its callee's spans
// before it counts as a call to a system that sends none. The SDK's default
// batch export timeout (OTEL_BSP_EXPORT_TIMEOUT, 30s): a callee's batch that
// is going to arrive has arrived by then, and a map has no use for a call
// sooner than that.
const serviceMapSettle = 30 * time.Second

const (
	serviceMapWindowTraces = `SELECT trace_id FROM trace_summaries WHERE start_ts >= make_timestamp_ns(?) AND start_ts < make_timestamp_ns(?)`
	serviceMapOneTrace     = `SELECT ?::VARCHAR AS trace_id`

	// A window attributes a linked call to the linking span's trace, so each
	// call falls in exactly one window.
	serviceMapScopeHolders = `SELECT *, false AS outside FROM s`
	// One trace also shows who linked to it: a producer's trace would
	// otherwise never show its consumers.
	serviceMapLinkedHolders = `
	SELECT *, false AS outside FROM s
	UNION
	SELECT p.* EXCLUDE (attributes), NULL, NULL, NULL, NULL, NULL, true FROM projected p
	JOIN scope_links l ON l.source_trace_id = p.trace_id AND l.source_span_id = p.span_id
	JOIN scope_traces w ON w.trace_id = l.trace_id
	ANTI JOIN scope_traces own ON own.trace_id = p.trace_id`
)

// ServiceMap aggregates the calls recorded by traces that start in
// [from, to), the traces list's window rule. A non-empty service keeps only
// the calls it makes or receives. Edges are ordered most-called first.
func (s *Storage) ServiceMap(ctx context.Context, from, to time.Time, service string) (edges []ServiceMapEdge, err error) {
	ctx, span := startStorageSpan(ctx, "storage.ServiceMap")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_service_map", started, err) }()
	return s.serviceMap(ctx, serviceMapWindowTraces, serviceMapScopeHolders, []any{timestampNanos(from), timestampNanos(to)}, service)
}

// TraceServiceMap aggregates the calls recorded by one trace, following span
// links to and from other traces: a span this trace links to contributes its
// service as a caller, and a span that links into this trace as a callee.
func (s *Storage) TraceServiceMap(ctx context.Context, traceID string) (edges []ServiceMapEdge, err error) {
	ctx, span := startStorageSpan(ctx, "storage.TraceServiceMap")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_trace_service_map", started, err) }()
	return s.serviceMap(ctx, serviceMapOneTrace, serviceMapLinkedHolders, []any{traceID}, "")
}

type serviceMapEdgeKey struct {
	source, kind, target, detail string
	async                        bool
}

func (s *Storage) serviceMap(ctx context.Context, scope, holders string, scopeArgs []any, service string) ([]ServiceMapEdge, error) {
	now := time.Now
	if s.opts.Now != nil {
		now = s.opts.Now
	}
	args := append(scopeArgs, timestampNanos(now().Add(-serviceMapSettle)), service, service, service)
	rows, err := s.DB().QueryContext(ctx, fmt.Sprintf(serviceMapQuery, scope, holders), args...)
	if err != nil {
		return nil, fmt.Errorf("storage: service map: %w", err)
	}
	defer func() { _ = rows.Close() }()
	edges := make([]ServiceMapEdge, 0)
	// Edge rows sort before operation rows, so every operation finds its edge.
	index := map[serviceMapEdgeKey]int{}
	for rows.Next() {
		var (
			edge        ServiceMapEdge
			operation   ServiceMapOperation
			isOperation bool
		)
		if err = rows.Scan(&edge.Source, &edge.TargetKind, &edge.Target, &edge.TargetDetail, &edge.Async, &isOperation,
			&operation.Name, &operation.SpanService, &operation.SpanKind,
			&operation.Calls, &operation.Errors, &operation.P50Ms, &operation.P95Ms, &operation.P99Ms); err != nil {
			return nil, fmt.Errorf("storage: scan service map: %w", err)
		}
		key := serviceMapEdgeKey{edge.Source, string(edge.TargetKind), edge.Target, edge.TargetDetail, edge.Async}
		if !isOperation {
			edge.ServiceMapStats = operation.ServiceMapStats
			edge.Operations = []ServiceMapOperation{}
			index[key] = len(edges)
			edges = append(edges, edge)
			continue
		}
		at := index[key]
		edges[at].Operations = append(edges[at].Operations, operation)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: read service map: %w", err)
	}
	return edges, nil
}
