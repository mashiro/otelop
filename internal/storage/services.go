package storage

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// ServiceSummary is one service.name with its signal counts inside a window.
// The counts equal the lengths of the traces, logs, and metrics lists scoped
// to service_name:"<Name>" over the same window. SDKLanguage is the most
// common telemetry.sdk.language among the service's retained resources.
// LastSeen spans all retained data regardless of the window: the latest span
// end, log timestamp, or metric point timestamp.
type ServiceSummary struct {
	Name        string
	SDKLanguage *string
	TraceCount  int64
	LogCount    int64
	MetricCount int64
	LastSeen    *time.Time
}

// servicesQuery reads each fact table in grouped passes (spans once per
// resource and once joined to the window's traces) instead of probing per
// service.
//
// Resources outlive their signals until the next sweep prunes them, so a
// service is listed only when one of its resources still owns a span, log,
// or metric series. Resources without a service.name contribute
// only to the unfiltered counts.
//
// The lists' service_name:"X" filter is a case-insensitive ILIKE, so counts
// are keyed by lower(service_name): services differing only by case each
// report the combined counts their scoped lists would show.
//
// Placeholders: trace window from/to, log window from/to, metric window
// to/from. A metric counts when one of its series' ingestion lifetimes
// overlaps the window (first_seen < to AND last_seen >= from), the metrics
// list's rule.
const servicesQuery = `
WITH window_traces AS (
	SELECT trace_id FROM trace_summaries WHERE start_ts >= make_timestamp_ns(?) AND start_ts < make_timestamp_ns(?)
),
span_resources AS (
	SELECT resource_hash, max(end_ts) AS last_seen FROM spans GROUP BY resource_hash
),
trace_counts AS (
	SELECT lower(r.service_name) AS service_key, count(DISTINCT s.trace_id) AS trace_count
	FROM spans s
	JOIN window_traces w ON w.trace_id = s.trace_id
	JOIN resources r ON r.resource_hash = s.resource_hash
	GROUP BY 1
),
log_resources AS (
	SELECT resource_hash, max(ts) AS last_seen, count(*) FILTER (WHERE ts >= make_timestamp_ns(?) AND ts < make_timestamp_ns(?)) AS log_count
	FROM logs GROUP BY resource_hash
),
metric_resources AS (
	-- Presence follows metric_series; last_seen is the newest point timestamp,
	-- since series first_seen/last_seen record ingestion time.
	SELECT s.resource_hash, max(p.last_ts) AS last_seen
	FROM metric_series s
	LEFT JOIN (SELECT series_key, max(ts) AS last_ts FROM metric_points GROUP BY series_key) p
		ON p.series_key = s.series_key
	GROUP BY s.resource_hash
),
metric_counts AS (
	SELECT lower(s.service_name) AS service_key, count(DISTINCT (s.service_name, s.metric_name)) AS metric_count
	FROM metric_series s
	JOIN resources r ON r.resource_hash = s.resource_hash
	WHERE s.first_seen < make_timestamp_ns(?) AND s.last_seen >= make_timestamp_ns(?)
	GROUP BY 1
),
retained AS (
	SELECT
		r.service_name, lower(r.service_name) AS service_key,
		nullif(json_extract_string(r.attributes, '/telemetry.sdk.language'), '') AS sdk_language,
		greatest(sp.last_seen, lg.last_seen, mt.last_seen) AS last_seen,
		coalesce(lg.log_count, 0) AS log_count
	FROM resources r
	LEFT JOIN span_resources sp ON sp.resource_hash = r.resource_hash
	LEFT JOIN log_resources lg ON lg.resource_hash = r.resource_hash
	LEFT JOIN metric_resources mt ON mt.resource_hash = r.resource_hash
	WHERE r.service_name <> ''
		AND (sp.resource_hash IS NOT NULL OR lg.resource_hash IS NOT NULL OR mt.resource_hash IS NOT NULL)
),
log_counts AS (
	SELECT service_key, sum(log_count)::BIGINT AS log_count FROM retained GROUP BY service_key
),
languages AS (
	-- Most resources win; ties resolve to the alphabetically first language.
	SELECT service_name, arg_min(sdk_language, (-resources, sdk_language)) AS sdk_language
	FROM (
		SELECT service_name, sdk_language, count(*) AS resources
		FROM retained WHERE sdk_language IS NOT NULL
		GROUP BY service_name, sdk_language
	)
	GROUP BY service_name
),
services AS (
	SELECT service_name, any_value(service_key) AS service_key, max(last_seen) AS last_seen
	FROM retained GROUP BY service_name
)
SELECT
	v.service_name, l.sdk_language,
	coalesce(t.trace_count, 0), coalesce(c.log_count, 0), coalesce(m.metric_count, 0),
	v.last_seen
FROM services v
LEFT JOIN languages l ON l.service_name = v.service_name
LEFT JOIN trace_counts t ON t.service_key = v.service_key
LEFT JOIN log_counts c ON c.service_key = v.service_key
LEFT JOIN metric_counts m ON m.service_key = v.service_key
ORDER BY v.service_name
`

// Services summarizes every service.name that still owns a retained span,
// log, or metric series, with signal counts inside [from, to). A service with
// retained data but nothing in the window is still listed with zero counts.
// See servicesQuery for the exact count semantics.
func (s *Storage) Services(ctx context.Context, from, to time.Time) (items []ServiceSummary, err error) {
	ctx, span := startStorageSpan(ctx, "storage.Services")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_services", started, err) }()
	// Clamped nanoseconds: GraphQL windows can exceed the TIMESTAMP_NS range.
	fromArg, toArg := timestampNanos(from), timestampNanos(to)
	rows, err := s.DB().QueryContext(ctx, servicesQuery, fromArg, toArg, fromArg, toArg, toArg, fromArg)
	if err != nil {
		return nil, fmt.Errorf("storage: list services: %w", err)
	}
	defer func() { _ = rows.Close() }()
	items = make([]ServiceSummary, 0)
	for rows.Next() {
		var (
			item     ServiceSummary
			language sql.NullString
			lastSeen sql.NullTime
		)
		if err = rows.Scan(&item.Name, &language, &item.TraceCount, &item.LogCount, &item.MetricCount, &lastSeen); err != nil {
			return nil, fmt.Errorf("storage: scan service summary: %w", err)
		}
		if language.Valid {
			item.SDKLanguage = &language.String
		}
		if lastSeen.Valid {
			item.LastSeen = &lastSeen.Time
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// SignalCounts reports unfiltered list sizes in a time window.
type SignalCounts struct {
	TraceCount  int64
	LogCount    int64
	MetricCount int64
}

func (s *Storage) SignalCounts(ctx context.Context, from, to time.Time) (counts SignalCounts, err error) {
	ctx, span := startStorageSpan(ctx, "storage.SignalCounts")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_signal_counts", started, err) }()
	err = s.DB().QueryRowContext(ctx, `
		SELECT
			(SELECT count(*) FROM trace_summaries WHERE start_ts >= make_timestamp_ns($1) AND start_ts < make_timestamp_ns($2)),
			(SELECT count(*) FROM logs WHERE ts >= make_timestamp_ns($1) AND ts < make_timestamp_ns($2)),
			(SELECT count(DISTINCT (service_name, metric_name)) FROM metric_series
			 WHERE first_seen < make_timestamp_ns($2) AND last_seen >= make_timestamp_ns($1))
	`, timestampNanos(from), timestampNanos(to)).Scan(&counts.TraceCount, &counts.LogCount, &counts.MetricCount)
	if err != nil {
		return counts, fmt.Errorf("storage: count signals: %w", err)
	}
	return counts, nil
}
