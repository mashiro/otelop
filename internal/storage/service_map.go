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
//     parent is already a pair. The linked span may lie outside the window.
//   - remote: a CLIENT or PRODUCER span with no child in another service,
//     named by db.system.name, messaging.system.name, or server.address. A
//     span with a CLIENT or PRODUCER child is a wrapper (an RPC call around
//     the HTTP request that carries it) and the child is the call.
//
// Spans without a service.name take no part: the UI has no node for them.
// %s is the CTE selecting the traces to read.
const serviceMapQuery = `
WITH scope_traces AS (%s),
s AS (
	SELECT
		sp.trace_id, sp.span_id, coalesce(sp.parent_span_id, '') AS parent_span_id, sp.name, coalesce(sp.kind, '') AS kind,
		(epoch_ns(sp.end_ts) - epoch_ns(sp.start_ts)) / 1000000.0 AS duration_ms,
		coalesce(sp.status_code = 'Error', false) AS failed,
		r.service_name AS service,
		CASE WHEN sp.kind IN ('Client', 'Producer') THEN sp.attributes END AS call_attributes
	FROM spans sp
	JOIN scope_traces w ON w.trace_id = sp.trace_id
	JOIN resources r ON r.resource_hash = sp.resource_hash
	WHERE r.service_name <> ''
),
pairs AS (
	SELECT
		p.trace_id, p.span_id AS caller_span_id,
		p.service AS source, c.service AS target,
		(p.kind = 'Producer' OR c.kind = 'Consumer') AS async,
		CASE WHEN p.kind IN ('Client', 'Producer') THEN p ELSE c END AS read
	FROM s c
	JOIN s p ON p.trace_id = c.trace_id AND p.span_id = c.parent_span_id
	WHERE c.service <> p.service
),
links AS (
	SELECT DISTINCT h.trace_id, h.span_id, t.service_name AS source, h AS read
	FROM s h
	JOIN span_links l ON l.source_trace_id = h.trace_id AND l.source_span_id = h.span_id
	JOIN (
		SELECT sp.trace_id, sp.span_id, r.service_name
		FROM spans sp JOIN resources r ON r.resource_hash = sp.resource_hash
	) t ON t.trace_id = l.trace_id AND t.span_id = l.span_id
	WHERE t.service_name <> '' AND t.service_name <> h.service
		AND NOT (l.trace_id = h.trace_id AND l.span_id = h.parent_span_id)
),
remote AS (
	SELECT
		c.service AS source, c AS read,
		nullif(json_extract_string(c.call_attributes, '/db.system.name'), '') AS db_system,
		nullif(json_extract_string(c.call_attributes, '/messaging.system.name'), '') AS messaging_system,
		nullif(json_extract_string(c.call_attributes, '/server.address'), '') AS address
	FROM s c
	WHERE c.call_attributes IS NOT NULL
		AND NOT EXISTS (SELECT 1 FROM pairs p WHERE p.trace_id = c.trace_id AND p.caller_span_id = c.span_id)
		AND NOT EXISTS (
			SELECT 1 FROM s k
			WHERE k.trace_id = c.trace_id AND k.parent_span_id = c.span_id AND k.call_attributes IS NOT NULL
		)
),
calls AS (
	SELECT source, 'service' AS target_kind, target, '' AS target_detail, async, read FROM pairs
	UNION ALL
	SELECT source, 'service', read.service, '', true, read FROM links
	UNION ALL
	SELECT
		source,
		CASE WHEN db_system IS NOT NULL THEN 'database' WHEN messaging_system IS NOT NULL THEN 'messaging' ELSE 'address' END,
		coalesce(db_system, messaging_system, address),
		CASE
			WHEN db_system IS NOT NULL THEN coalesce(json_extract_string(read.call_attributes, '/db.namespace'), '')
			WHEN messaging_system IS NOT NULL THEN coalesce(json_extract_string(read.call_attributes, '/messaging.destination.name'), '')
			ELSE ''
		END,
		false, read
	FROM remote
	WHERE coalesce(db_system, messaging_system, address) IS NOT NULL
)
SELECT
	source, target_kind, target, target_detail, async,
	GROUPING(read.name) = 0 AS is_operation,
	coalesce(read.name, ''), coalesce(read.service, ''), coalesce(read.kind, ''),
	count(*), count(*) FILTER (WHERE read.failed),
	quantile_cont(read.duration_ms, 0.5), quantile_cont(read.duration_ms, 0.95), quantile_cont(read.duration_ms, 0.99)
FROM calls
WHERE ? = '' OR source = ? OR (target_kind = 'service' AND target = ?)
GROUP BY GROUPING SETS (
	(source, target_kind, target, target_detail, async),
	(source, target_kind, target, target_detail, async, read.name, read.service, read.kind)
)
ORDER BY is_operation, count(*) DESC, source, target_kind, target, target_detail, async, 7, 8, 9
`

const (
	serviceMapWindowTraces = `SELECT trace_id FROM trace_summaries WHERE start_ts >= make_timestamp_ns(?) AND start_ts < make_timestamp_ns(?)`
	serviceMapOneTrace     = `SELECT ?::VARCHAR AS trace_id`
)

// ServiceMap aggregates the calls recorded by traces that start in
// [from, to), the traces list's window rule. A non-empty service keeps only
// the calls it makes or receives. Edges are ordered most-called first.
func (s *Storage) ServiceMap(ctx context.Context, from, to time.Time, service string) (edges []ServiceMapEdge, err error) {
	ctx, span := startStorageSpan(ctx, "storage.ServiceMap")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_service_map", started, err) }()
	return s.serviceMap(ctx, serviceMapWindowTraces, []any{timestampNanos(from), timestampNanos(to)}, service)
}

// TraceServiceMap aggregates the calls recorded by one trace. A linked span
// of another trace contributes its service as the caller.
func (s *Storage) TraceServiceMap(ctx context.Context, traceID string) (edges []ServiceMapEdge, err error) {
	ctx, span := startStorageSpan(ctx, "storage.TraceServiceMap")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_trace_service_map", started, err) }()
	return s.serviceMap(ctx, serviceMapOneTrace, []any{traceID}, "")
}

type serviceMapEdgeKey struct {
	source, kind, target, detail string
	async                        bool
}

func (s *Storage) serviceMap(ctx context.Context, scope string, scopeArgs []any, service string) ([]ServiceMapEdge, error) {
	args := append(scopeArgs, service, service, service)
	rows, err := s.DB().QueryContext(ctx, fmt.Sprintf(serviceMapQuery, scope), args...)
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
