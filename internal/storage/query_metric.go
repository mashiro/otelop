package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	duckdb "github.com/duckdb/duckdb-go/v2"
	"github.com/google/uuid"
	"go.opentelemetry.io/otel/attribute"
)

// MetricSummary is one (service_name, metric_name) group — the same
// granularity the old store package's MetricData used (grouped across every
// attribute-series, not one row per series), reproduced here by grouping
// metric_series rows. SeriesKeys lets a caller inspect which series make up
// the group without a second lookup; MetricPoints is the normal way to fetch
// its data points.
type MetricSummary struct {
	ServiceName string
	MetricName  string
	Type        string
	// Temporality ("cumulative", "delta", or "" for Gauge) and IsMonotonic
	// follow the most recently seen series, like Type. Clients bucketing raw
	// points need them to average levels the way MetricAggregate does.
	Temporality string
	IsMonotonic bool
	Unit        string
	Description string
	LastSeen    time.Time
	SeriesKeys  []uint64
	// Resource is the resource attribute map of the group's most-recently-seen
	// series (arg_max by last_seen over the resources join) — the group-level
	// display value, roughly matching the old store package's "one MetricData carries
	// one resource" behavior even though each series stores its own hash.
	Resource map[string]any
	// PointCount and LatestValue are populated in batches for a metrics page,
	// avoiding one full-history query plus one latest-point query per item.
	PointCount  int
	LatestValue *float64
}

type MetricCursor struct {
	LastSeen    time.Time
	ServiceName string
	MetricName  string
}

// DerivedPoint is one metric observation with delta/cumulative values
// derived at query time (see docs/design/duckdb-storage.md's "Reads"
// section). Value and Cumulative are populated for Gauge/Sum; Count/
// CountCumulative/Sum/SumCumulative/Min/Max for Histogram/
// ExponentialHistogram/Summary — mirroring the old store package's DataPoint shape,
// except every field that could be a baseline observation is a pointer so
// SQL NULL round-trips instead of being silently coerced to zero.
type DerivedPoint struct {
	ID        uuid.UUID
	SeriesKey uint64
	TS        time.Time
	// Type is this point's series' metric_type (e.g. "Sum", "Histogram"),
	// carried per-row rather than only at the MetricSummary/group level so a
	// caller filtering baseline observations (see FilterDerivedPoints) can
	// decide which of Value/Count is the meaningful field without a
	// separate group-metadata lookup — the top-level metricPoints query
	// (issue #162) has no MetricSummary in hand the way MetricResolver does.
	Type            string
	Value           *float64
	Cumulative      *float64
	Count           *float64
	CountCumulative *float64
	Sum             *float64
	SumCumulative   *float64
	Min             *float64
	Max             *float64
	Attributes      map[string]any
}

// distributionTypesSQL is metricTypesAreDistribution's SQL-side twin: the
// literal IN-list every derived-point query below gates distribution output
// columns (out_count/out_sum/...) on. Keeping the Go rule and the SQL
// fragment next to each other, both spelling out the exact same three
// OTLP metric type names, is what keeps them from drifting apart.
const distributionTypesSQL = `('Histogram', 'ExponentialHistogram', 'Summary')`

// predecessorRequiredSQL identifies source series whose first selected point
// needs an older observation for lag-based delta derivation. Delta sources,
// Gauges, and non-monotonic Sums derive entirely from the selected window.
const predecessorRequiredSQL = `(temporality = 'cumulative' AND (` +
	`(metric_type = 'Sum' AND is_monotonic) OR metric_type IN ` + distributionTypesSQL + `))`

// IsDistributionType reports whether metricType names one of the
// distribution shapes (Histogram/ExponentialHistogram/Summary), which carry
// Count/Sum instead of a plain Value — see DataPoint's schema doc comment
// and distributionTypesSQL, its SQL-side twin.
func IsDistributionType(metricType string) bool {
	return metricType == "Histogram" || metricType == "ExponentialHistogram" || metricType == "Summary"
}

// FilterDerivedPoints drops baseline observations — a point with nothing to
// derive a delta against yet, invisible to any caller (internal/broadcast's
// WebSocket path and internal/graphql's GraphQL surface both apply this
// exact rule) — using each row's own Type rather than a separately-fetched
// MetricSummary, so every caller filters through one implementation.
func FilterDerivedPoints(points []DerivedPoint) []DerivedPoint {
	filtered := make([]DerivedPoint, 0, len(points))
	for _, p := range points {
		if p.Value == nil {
			continue
		}
		if IsDistributionType(p.Type) && p.Count == nil {
			continue
		}
		filtered = append(filtered, p)
	}
	return filtered
}

// metricsPageQuery groups metric_series by (service_name, metric_name) —
// deliberately not by series_key, since a single MetricSummary must
// represent every attribute-series belonging to a metric, matching
// the old store package's convertMetrics grouping (see metricKey). Series filtering
// is the standard interval-overlap test between the series' [first_seen,
// last_seen] lifetime and the query range [from, to): first_seen < to AND
// last_seen >= from. Filtering on last_seen alone would exclude a series
// that is still being observed now (last_seen ≈ now) from every past
// window — exactly the history-browsing case this query layer exists for.
//
// After search parameters, to binds before from (the reverse of other lists).
const metricsPageQuery = `
WITH filtered AS (
	SELECT s.*, r.attributes::VARCHAR AS resource_json, (%s) AS matches
	FROM metric_series s
	JOIN resources r ON r.resource_hash = s.resource_hash
	WHERE s.first_seen < ? AND s.last_seen >= ?
)
SELECT
	service_name,
	metric_name,
	arg_max(metric_type, last_seen)   AS metric_type,
	arg_max(COALESCE(temporality, ''), last_seen) AS temporality,
	arg_max(COALESCE(is_monotonic, FALSE), last_seen) AS is_monotonic,
	arg_max(unit, last_seen)          AS unit,
	arg_max(description, last_seen)   AS description,
	max(last_seen)                    AS last_seen,
	list(series_key)                  AS series_keys,
	arg_max(resource_json, last_seen) AS resource_json
FROM filtered
GROUP BY service_name, metric_name
HAVING bool_or(matches) AND (CAST(? AS BOOLEAN) OR max(last_seen) < ?
	OR (max(last_seen) = ? AND service_name < ?)
	OR (max(last_seen) = ? AND service_name = ? AND metric_name < ?))
ORDER BY last_seen DESC, service_name DESC, metric_name DESC
LIMIT ?
`

// MetricsPage returns a page of metric groups (one per distinct
// service+metric name pair, most-recently-active first), fetching one extra
// group to report whether another page exists without an exact count.
func (s *Storage) MetricsPage(ctx context.Context, from, to time.Time, after *MetricCursor, limit int) ([]MetricSummary, bool, error) {
	return s.MetricsPageSearch(ctx, from, to, after, limit, "", true)
}

// MetricsPageSearch is MetricsPage with a case-insensitive substring search
// over metric names and structured conditions on individual series.
// summaryStats includes page-wide point counts and latest values when needed.
func (s *Storage) MetricsPageSearch(ctx context.Context, from, to time.Time, after *MetricCursor, limit int, search string, summaryStats bool) (items []MetricSummary, hasNextPage bool, err error) {
	ctx, span := startStorageSpan(ctx, "storage.MetricsPage", attribute.Int("db.limit", limit))
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metrics", started, err) }()
	predicate, searchArgs := metricSearchSQL(search)
	queryLimit := pageLimit(limit)
	if limit > 0 {
		queryLimit++
	}
	firstPage, cursorSeen, cursorService, cursorName := metricCursorArgs(after)
	toArg := duckdb.Typed(to, duckdb.TYPE_TIMESTAMP_NS)
	fromArg := duckdb.Typed(from, duckdb.TYPE_TIMESTAMP_NS)
	cursorArg := duckdb.Typed(cursorSeen, duckdb.TYPE_TIMESTAMP_NS)
	args := append(searchArgs, toArg, fromArg)
	args = append(args, firstPage, cursorArg, cursorArg, cursorService, cursorArg, cursorService, cursorName, queryLimit)
	rows, err := s.DB().QueryContext(ctx, fmt.Sprintf(metricsPageQuery, predicate), args...)
	if err != nil {
		return nil, false, fmt.Errorf("storage: query metrics page: %w", err)
	}
	defer func() { _ = rows.Close() }()

	items = make([]MetricSummary, 0)
	for rows.Next() {
		var (
			m           MetricSummary
			seriesKeys  any
			resourceRaw *string
		)
		if err := rows.Scan(&m.ServiceName, &m.MetricName, &m.Type, &m.Temporality, &m.IsMonotonic, &m.Unit, &m.Description, &m.LastSeen, &seriesKeys, &resourceRaw); err != nil {
			return nil, false, fmt.Errorf("storage: scan metric summary: %w", err)
		}
		m.SeriesKeys = decodeSeriesKeys(seriesKeys)
		resource, err := decodeAttrs(resourceRaw)
		if err != nil {
			return nil, false, err
		}
		m.Resource = resource
		items = append(items, m)
	}
	if err := rows.Err(); err != nil {
		return nil, false, fmt.Errorf("storage: iterate metrics page: %w", err)
	}
	if limit > 0 && len(items) > limit {
		hasNextPage = true
		items = items[:limit]
	}
	if summaryStats {
		if err := s.populateMetricSummaryStats(ctx, items, from, to); err != nil {
			return nil, false, err
		}
	}
	return items, hasNextPage, nil
}

func metricCursorArgs(after *MetricCursor) (bool, time.Time, string, string) {
	if after == nil {
		return true, time.Unix(0, 0).UTC(), "", ""
	}
	return false, after.LastSeen, after.ServiceName, after.MetricName
}

// populateMetricSummaryStats resolves the two metrics-list glance fields in
// two page-wide queries. This keeps Query.metrics at a constant number of SQL
// round trips instead of resolving pointCount and latestValue once per item.
func (s *Storage) populateMetricSummaryStats(ctx context.Context, items []MetricSummary, from, to time.Time) (err error) {
	ctx, span := startStorageSpan(ctx, "storage.populateMetricSummaryStats", attribute.Int("db.rows", len(items)))
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_summary_stats", started, err) }()
	if len(items) == 0 {
		return nil
	}
	values := make([]string, len(items))
	args := make([]any, 0, len(items)*2+3)
	for i := range items {
		values[i] = "(?, ?)"
		args = append(args, items[i].ServiceName, items[i].MetricName)
	}
	selected := strings.Join(values, ", ")

	countQuery := `
WITH selected(service_name, metric_name) AS (VALUES ` + selected + `),
target_series AS (
	SELECT s.service_name, s.metric_name, s.series_key, s.metric_type,
		s.temporality, s.is_monotonic
	FROM selected x
	JOIN metric_series s USING (service_name, metric_name)
), window_points AS (
	SELECT s.service_name, s.metric_name, s.series_key, s.metric_type,
		s.temporality, s.is_monotonic, p.ts,
		coalesce(p.value_double, cast(p.value_int AS DOUBLE)) AS value,
		cast(p.count AS DOUBLE) AS count
	FROM target_series s
	JOIN metric_points p USING (series_key)
	WHERE p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?)
), represented_series AS (
	SELECT DISTINCT series_key FROM window_points
	WHERE ` + predecessorRequiredSQL + `
), predecessor_series AS (
	SELECT DISTINCT p.series_key
	FROM metric_points p
	JOIN represented_series r USING (series_key)
	WHERE p.ts < make_timestamp_ns(?)
), series_counts AS (
	SELECT service_name, metric_name, series_key,
		bool_or(` + predecessorRequiredSQL + `) AS requires_predecessor,
		count(*) FILTER (WHERE resolvable) AS resolvable_points,
		arg_min(resolvable, ts) AS first_resolvable
	FROM (
		SELECT *, CASE WHEN metric_type IN ` + distributionTypesSQL + `
			THEN count IS NOT NULL ELSE value IS NOT NULL END AS resolvable
		FROM window_points
	)
	GROUP BY service_name, metric_name, series_key
)
SELECT c.service_name, c.metric_name, sum(c.resolvable_points - CASE
	WHEN c.requires_predecessor AND c.first_resolvable AND p.series_key IS NULL THEN 1 ELSE 0
END)
FROM series_counts c
LEFT JOIN predecessor_series p USING (series_key)
GROUP BY c.service_name, c.metric_name`
	countArgs := append(args, timestampNanos(from), timestampNanos(to), timestampNanos(from))
	rows, err := s.DB().QueryContext(ctx, countQuery, countArgs...)
	if err != nil {
		return fmt.Errorf("storage: query metric summary point counts: %w", err)
	}
	counts := make(map[string]int, len(items))
	for rows.Next() {
		var serviceName, metricName string
		var count int
		if err := rows.Scan(&serviceName, &metricName, &count); err != nil {
			_ = rows.Close()
			return fmt.Errorf("storage: scan metric summary point count: %w", err)
		}
		counts[serviceName+"\x00"+metricName] = count
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("storage: close metric summary point counts: %w", err)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("storage: iterate metric summary point counts: %w", err)
	}

	latestQuery := `
WITH selected(service_name, metric_name) AS (VALUES ` + selected + `),
targets AS (
	SELECT s.service_name, s.metric_name, arg_max(s.series_key, s.last_seen) AS series_key
	FROM selected x JOIN metric_series s USING (service_name, metric_name)
	GROUP BY s.service_name, s.metric_name
), recent_points AS (
	SELECT p.series_key, p.id, p.ts, p.value_double, p.value_int, p.count, p.sum
	FROM targets t JOIN metric_points p USING (series_key)
	WHERE p.ts >= make_timestamp_ns(?)
	QUALIFY row_number() OVER (PARTITION BY p.series_key ORDER BY p.ts DESC, p.id DESC) <= 2
), short_series AS (
	SELECT series_key FROM targets
	ANTI JOIN (SELECT series_key FROM recent_points GROUP BY series_key HAVING count(*) >= 2) USING (series_key)
), older_points AS (
	SELECT p.series_key, p.id, p.ts, p.value_double, p.value_int, p.count, p.sum
	FROM short_series t JOIN metric_points p USING (series_key)
	WHERE p.ts < make_timestamp_ns(?)
	QUALIFY row_number() OVER (PARTITION BY p.series_key ORDER BY p.ts DESC, p.id DESC) <= 2
), points AS (
	SELECT t.service_name, t.metric_name, p.series_key, p.ts,
		coalesce(p.value_double, cast(p.value_int AS DOUBLE)) AS value,
		cast(p.count AS DOUBLE) AS count, p.sum,
		s.metric_type, s.temporality, s.is_monotonic
	FROM (SELECT * FROM recent_points UNION ALL SELECT * FROM older_points) p
	JOIN targets t USING (series_key) JOIN metric_series s USING (series_key)
	QUALIFY row_number() OVER (PARTITION BY p.series_key ORDER BY p.ts DESC, p.id DESC) <= 2
),
derived AS (
	SELECT *,
		CASE WHEN metric_type = 'Sum' AND temporality = 'cumulative' AND is_monotonic
			THEN CASE WHEN lag(value) OVER w IS NULL THEN NULL
				WHEN value < lag(value) OVER w THEN value ELSE value - lag(value) OVER w END
			ELSE value END AS scalar_value,
		CASE WHEN temporality = 'cumulative'
			THEN CASE WHEN lag(count) OVER w IS NULL THEN NULL
				WHEN count < lag(count) OVER w THEN count ELSE count - lag(count) OVER w END
			ELSE count END AS count_delta,
		CASE WHEN temporality = 'cumulative'
			THEN CASE WHEN lag(sum) OVER w IS NULL THEN NULL
				WHEN sum < lag(sum) OVER w THEN sum ELSE sum - lag(sum) OVER w END
			ELSE sum END AS sum_delta
	FROM points WINDOW w AS (PARTITION BY series_key ORDER BY ts)
)
SELECT service_name, metric_name,
	CASE WHEN metric_type IN ` + distributionTypesSQL + `
		THEN CASE WHEN sum_delta IS NULL OR count_delta IS NULL OR count_delta <= 0 THEN NULL ELSE sum_delta / count_delta END
		ELSE scalar_value END AS latest_value
FROM derived QUALIFY row_number() OVER (PARTITION BY service_name, metric_name ORDER BY ts DESC) = 1`
	// The two newest observations are taken from a constant recent range so
	// DuckDB can skip older row groups; any range [L, ∞) holding two of a
	// series' points holds its newest two, and series with fewer fall back
	// to the older probe, so the anchor only affects cost. LastSeen is the
	// ingest time of the group's newest series, which normally trails its
	// newest observation by one export interval.
	recentFrom := items[0].LastSeen
	for i := range items {
		if items[i].LastSeen.Before(recentFrom) {
			recentFrom = items[i].LastSeen
		}
	}
	recentFromNanos := timestampNanos(recentFrom.Add(-metricPredecessorLookback))
	latestArgs := append(append([]any{}, args...), recentFromNanos, recentFromNanos)
	rows, err = s.DB().QueryContext(ctx, latestQuery, latestArgs...)
	if err != nil {
		return fmt.Errorf("storage: query metric summary latest values: %w", err)
	}
	latest := make(map[string]*float64, len(items))
	for rows.Next() {
		var serviceName, metricName string
		var value sql.NullFloat64
		if err := rows.Scan(&serviceName, &metricName, &value); err != nil {
			_ = rows.Close()
			return fmt.Errorf("storage: scan metric summary latest value: %w", err)
		}
		latest[serviceName+"\x00"+metricName] = nullFloatPtr(value)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("storage: close metric summary latest values: %w", err)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("storage: iterate metric summary latest values: %w", err)
	}

	for i := range items {
		key := items[i].ServiceName + "\x00" + items[i].MetricName
		items[i].PointCount = counts[key]
		items[i].LatestValue = latest[key]
	}
	return nil
}

// decodeSeriesKeys converts the driver's generic representation of
// `list(series_key)` (a []any of boxed UBIGINT elements) into []uint64.
func decodeSeriesKeys(raw any) []uint64 {
	elems, ok := raw.([]any)
	if !ok {
		return nil
	}
	keys := make([]uint64, 0, len(elems))
	for _, e := range elems {
		switch v := e.(type) {
		case uint64:
			keys = append(keys, v)
		case int64:
			keys = append(keys, uint64(v))
		}
	}
	return keys
}

// pointBucketsSQL packs the bucket columns of a metric_points row p that
// bucketsResetSQL compares; NULL for a point that is not a histogram.
const pointBucketsSQL = `CASE WHEN p.histogram_layout_hash IS NULL THEN NULL ELSE {
		'layout': p.histogram_layout_hash,
		'explicit': coalesce(p.bucket_counts, []),
		'zero': coalesce(p.zero_count, 0),
		'positive_offset': cast(coalesce(p.positive_offset, 0) AS BIGINT),
		'positive': coalesce(p.positive_bucket_counts, []),
		'negative_offset': cast(coalesce(p.negative_offset, 0) AS BIGINT),
		'negative': coalesce(p.negative_bucket_counts, [])
	} END`

// sliceSumSQL sums list's elements at the zero-based positions first to last,
// both inclusive, of which any may lie outside the list.
func sliceSumSQL(list, first, last string) string {
	return fmt.Sprintf(`(CASE WHEN (%[3]s) < 0 OR (%[2]s) >= len(%[1]s) OR (%[3]s) < (%[2]s) THEN 0
		ELSE coalesce(list_sum(list_slice(%[1]s, greatest(%[2]s, 0) + 1, least(%[3]s, len(%[1]s) - 1) + 1)), 0) END)`,
		list, first, last)
}

// bucketsResetSideSQL is bucketsResetSQL's test of one side of zero: whether
// a bucket of the point holds fewer observations than the previous point's
// buckets that map into it, or the previous point has observations where the
// point has no bucket. Buckets below cutoff are in the zero count on both
// sides and take no part.
func bucketsResetSideSQL(side string) string {
	current, offset := "buckets."+side, "buckets."+side+"_offset"
	previous, previousOffset := "prev_buckets."+side, "prev_buckets."+side+"_offset"
	aligned := `(CASE WHEN ` + offset + ` + j < cutoff THEN 0 ELSE ` +
		sliceSumSQL(previous, `(`+offset+` + j) * merged - `+previousOffset, `(`+offset+` + j + 1) * merged - 1 - `+previousOffset) + ` END)`
	kept := `(CASE WHEN ` + offset + ` + j < cutoff THEN 0 ELSE ` + current + `[j + 1] END)`
	return `(coalesce(list_bool_or(list_transform(range(len(` + current + `)), lambda j: ` + aligned + ` > ` + kept + `)), false)
		OR coalesce(list_sum(` + previous + `), 0) > ` + foldedSQL(previous, previousOffset, "cutoff * merged") + `
			+ coalesce(list_sum(list_transform(range(len(` + current + `)), lambda j: ` + aligned + `)), 0))`
}

// foldedSQL sums the buckets of list, whose first is at index offset, that
// lie below the index limit.
func foldedSQL(list, offset, limit string) string {
	return sliceSumSQL(list, "0", limit+" - "+offset+" - 1")
}

// bucketsResetSQL is differenceBuckets' reset as SQL, so count_delta and
// sum_delta take a point whole exactly when distributionAccumulator.add
// does: the buckets of a point describe the same ranges as the previous
// point's and cannot have grown out of them. It reads the columns judged's
// inner SELECT provides. merged is how many of the previous point's buckets
// make one of the point's, and cutoff the index below which both points'
// buckets count as part of the zero bucket (zeroFold); with equal thresholds
// it lies below every index. Both are columns rather than a subquery of this
// expression: DuckDB works a subquery out for every row, while it leaves a
// CASE branch alone for the rows an earlier branch decided.
var bucketsResetSQL = `CASE
			WHEN buckets IS NULL OR prev_buckets IS NULL THEN FALSE
			WHEN kind = 'exponential' AND prev_kind = 'exponential' THEN
				CASE
					WHEN scale IS NULL OR prev_scale IS NULL
						OR scale NOT BETWEEN -30 AND 30 OR prev_scale NOT BETWEEN -30 AND 30
						OR isnan(threshold) OR isnan(prev_threshold) OR isinf(threshold)
						OR threshold < 0 OR prev_threshold < 0 THEN FALSE
					WHEN scale > prev_scale OR threshold < prev_threshold THEN TRUE
					-- Nearly every point has its predecessor's scale, threshold and
					-- bucket range, and is then compared position by position; the
					-- branch below gives the same answer for it at several times the cost.
					WHEN scale = prev_scale AND threshold = prev_threshold
						AND buckets.positive_offset = prev_buckets.positive_offset
						AND len(buckets.positive) = len(prev_buckets.positive)
						AND buckets.negative_offset = prev_buckets.negative_offset
						AND len(buckets.negative) = len(prev_buckets.negative) THEN
						buckets.zero < prev_buckets.zero
						OR coalesce(list_bool_or(list_transform(buckets.positive,
							lambda held, i: held < prev_buckets.positive[i])), false)
						OR coalesce(list_bool_or(list_transform(buckets.negative,
							lambda held, i: held < prev_buckets.negative[i])), false)
					ELSE buckets.zero + ` + foldedSQL("buckets.positive", "buckets.positive_offset", "cutoff") + ` + ` + foldedSQL("buckets.negative", "buckets.negative_offset", "cutoff") + `
							< prev_buckets.zero + ` + foldedSQL("prev_buckets.positive", "prev_buckets.positive_offset", "cutoff * merged") + ` + ` + foldedSQL("prev_buckets.negative", "prev_buckets.negative_offset", "cutoff * merged") + `
						OR ` + bucketsResetSideSQL("positive") + `
						OR ` + bucketsResetSideSQL("negative") + `
				END
			WHEN kind = 'exponential' OR prev_kind = 'exponential' THEN FALSE
			WHEN buckets.layout <> prev_buckets.layout OR len(buckets.explicit) <> len(prev_buckets.explicit) THEN FALSE
			ELSE coalesce(list_bool_or(list_transform(buckets.explicit,
				lambda held, i: held < prev_buckets.explicit[i])), false)
		END`

// metricDerivedFormula is the shared per-series delta/cumulative derivation
// (docs/design/duckdb-storage.md's "Reads" section): a `derived` CTE applying
// window functions partitioned by series_key so counter resets/cumulative
// baselines are resolved per-attribute-series before any caller merges or
// sums across series. It expects a preceding `points` CTE already in scope
// with columns request_index, id, series_key, ts, start_ts, value, count,
// sum, min, max, buckets, metric_type, temporality, is_monotonic, attrs_json — request_index is
// zero for single-group callers and separates windows for the batch caller.
// metricDerivedCTE below supplies the
// group/window-wide `points` selection MetricPoints and MetricAggregate
// share; metricLatestValueQuery supplies a narrower one (a single series'
// last two rows) so the exact same CASE logic can derive "the latest value"
// without re-deriving a group's entire retained history.
//
// Scalar (Gauge/Sum) and distribution (Histogram/ExponentialHistogram/
// Summary) points are never mixed within one series (see convert.go), so
// metric_type gates which output columns apply to a given row: Value/
// Cumulative for scalars, Count/CountCumulative/Sum/SumCumulative for
// distributions.
//
// Delta derivation (both value and count/sum) special-cases a counter reset
// by emitting the raw current value rather than dropping the row — see the
// DerivedPoint doc comment on why this differs from the old store package's
// seriesStore, which drops both the baseline and any reset observation
// entirely. A reset is a changed start_ts or a decrease; a stream that
// restarts and grows past its previous value before the next export shows
// only the former. A histogram that did so can still show it in its buckets
// (bucketsResetSQL), which the lagged and judged CTEs work out ahead of the
// derivation. A distribution's sum takes the reset decision of its count, as
// distributionAccumulator.add does, so the two describe the same
// observations and a sum that legitimately goes down (negative observations)
// is not mistaken for a reset.
var metricDerivedFormula = `
lagged AS (
	SELECT *, lag(buckets) OVER w AS prev_buckets
	FROM points
	WINDOW w AS (PARTITION BY request_index, series_key ORDER BY ts)
),
judged AS (
	SELECT
		request_index, id, series_key, ts, start_ts, value, count, sum, min, max,
		metric_type, temporality, is_monotonic, attrs_json,
		` + bucketsResetSQL + ` AS buckets_reset
	FROM (
		SELECT *, CASE
			WHEN threshold = prev_threshold THEN -4294967296
			WHEN position <> below AND (
				` + sliceSumSQL("prev_buckets.positive", "below * merged - prev_buckets.positive_offset", "(below + 1) * merged - 1 - prev_buckets.positive_offset") + ` > 0
				OR ` + sliceSumSQL("prev_buckets.negative", "below * merged - prev_buckets.negative_offset", "(below + 1) * merged - 1 - prev_buckets.negative_offset") + ` > 0
			) THEN below + 1
			ELSE below END AS cutoff
		FROM (
			SELECT *, cast(floor(position) AS BIGINT) AS below
			FROM (
				-- merged and position are worked out for every row, also those
				-- bucketsResetSQL decides without them, so their operands are
				-- kept in range here.
				SELECT g.*,
					lc.kind AS kind, lp.kind AS prev_kind,
					cast(lc.scale AS BIGINT) AS scale, cast(lp.scale AS BIGINT) AS prev_scale,
					coalesce(lc.zero_threshold, 0) AS threshold, coalesce(lp.zero_threshold, 0) AS prev_threshold,
					cast(1 AS BIGINT) << least(greatest(cast(lp.scale AS BIGINT) - cast(lc.scale AS BIGINT), 0), 60) AS merged,
					CASE WHEN lc.zero_threshold > coalesce(lp.zero_threshold, 0) AND lc.zero_threshold > 0
							AND NOT isnan(lc.zero_threshold) AND NOT isinf(lc.zero_threshold)
							AND lc.scale BETWEEN -30 AND 30
						THEN log2(lc.zero_threshold) * pow(2, lc.scale)
						ELSE 0 END AS position
				FROM lagged g
				LEFT JOIN histogram_layouts lc ON lc.layout_hash = g.buckets.layout
				LEFT JOIN histogram_layouts lp ON lp.layout_hash = g.prev_buckets.layout
			)
		)
	)
),
derived AS (
	SELECT
		request_index, id, series_key, ts, attrs_json, metric_type, temporality, is_monotonic,
		CASE
			WHEN metric_type = 'Sum' AND temporality = 'cumulative' AND is_monotonic THEN
				CASE WHEN lag(value) OVER w IS NULL THEN NULL
				     WHEN start_ts <> lag(start_ts) OVER w OR value < lag(value) OVER w THEN value
				     ELSE value - lag(value) OVER w END
			ELSE value
		END AS scalar_value,
		CASE
			WHEN metric_type = 'Sum' AND temporality = 'cumulative' AND is_monotonic THEN value
			WHEN metric_type = 'Sum' AND temporality = 'delta' AND is_monotonic THEN sum(value) OVER w
			ELSE NULL
		END AS scalar_cumulative,
		CASE
			WHEN temporality = 'cumulative' THEN
				CASE WHEN lag(count) OVER w IS NULL THEN NULL
				     WHEN start_ts <> lag(start_ts) OVER w OR count < lag(count) OVER w OR buckets_reset THEN count
				     ELSE count - lag(count) OVER w END
			ELSE count
		END AS count_delta,
		CASE
			WHEN temporality = 'cumulative' THEN count
			WHEN temporality = 'delta' THEN sum(count) OVER w
			ELSE NULL
		END AS count_cumulative,
		CASE
			WHEN temporality = 'cumulative' THEN
				CASE WHEN lag(sum) OVER w IS NULL THEN NULL
				     WHEN start_ts <> lag(start_ts) OVER w OR count < lag(count) OVER w OR buckets_reset THEN sum
				     ELSE sum - lag(sum) OVER w END
			ELSE sum
		END AS sum_delta,
		CASE
			WHEN temporality = 'cumulative' THEN sum
			WHEN temporality = 'delta' THEN sum(sum) OVER w
			ELSE NULL
		END AS sum_cumulative,
		min, max
	FROM judged
	WINDOW w AS (PARTITION BY request_index, series_key ORDER BY ts)
)
`

// metricDerivedCTE composes metricDerivedFormula onto the group/window-wide
// points selection MetricPoints and MetricAggregate share: every point across
// every attribute-series belonging to (service_name, metric_name) within
// [from, to). Placeholder order: service_name, metric_name, from (p.ts >=),
// to (p.ts <).
var metricDerivedCTE = `
WITH points AS (
	SELECT
		0 AS request_index,
		p.id, p.series_key, p.ts, p.start_ts,
		coalesce(p.value_double, cast(p.value_int AS DOUBLE)) AS value,
		cast(p.count AS DOUBLE) AS count, p.sum, p.min, p.max, ` + pointBucketsSQL + ` AS buckets,
		s.metric_type, s.temporality, s.is_monotonic, s.attributes::VARCHAR AS attrs_json
	FROM metric_points p
	JOIN metric_series s USING (series_key)
	WHERE s.service_name = ? AND s.metric_name = ? AND p.ts >= ? AND p.ts < ?
),
` + metricDerivedFormula

// metricPointsQuery derives per-point delta/cumulative values (via
// metricDerivedCTE) but merges every series belonging to the (service,
// metric) pair into one ts-ordered result, matching the old store package's
// "one MetricData, many attribute series" contract. metric_type rides along
// per row (not just fetched once at the group level) so a caller can filter
// baseline observations without a separate MetricSummary lookup — see
// DerivedPoint.Type and internal/storage's FilterDerivedPoints.
const metricPointsSelect = `
SELECT
	id, series_key, ts, attrs_json, metric_type,
	CASE
		WHEN metric_type IN ` + distributionTypesSQL + ` THEN
			CASE WHEN sum_delta IS NULL OR count_delta IS NULL OR count_delta <= 0 THEN 0
			     ELSE sum_delta / count_delta END
		ELSE scalar_value
	END AS out_value,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN NULL ELSE scalar_cumulative END AS out_cumulative,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN count_delta ELSE NULL END AS out_count,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN count_cumulative ELSE NULL END AS out_count_cumulative,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN sum_delta ELSE NULL END AS out_sum,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN sum_cumulative ELSE NULL END AS out_sum_cumulative,
	min, max
FROM derived
ORDER BY ts
`

var metricPointsQuery = metricDerivedCTE + metricPointsSelect

// metricPredecessorLookback bounds the first predecessor probe. The newest
// observation older than a window is almost always within one export
// interval, so probing a recent constant range lets DuckDB skip older row
// groups by zonemap; an unbounded `ts < from_ts` probe scales with retained
// history and made every WebSocket metric broadcast re-read the whole table.
// Series with no observation inside the lookback fall back to the unbounded
// probe, so the result never changes — only the cost of the common case.
const metricPredecessorLookback = time.Hour

// predecessorAggregateSQL keeps the (ts DESC, id DESC) tie-break of a
// row_number() ranking while letting DuckDB aggregate instead of sorting
// every older observation of a series.
const predecessorAggregateSQL = `arg_max({
		'id': p.id, 'ts': p.ts, 'start_ts': p.start_ts,
		'value': coalesce(p.value_double, cast(p.value_int AS DOUBLE)),
		'count': cast(p.count AS DOUBLE), 'sum': p.sum, 'min': p.min, 'max': p.max,
		'buckets': ` + pointBucketsSQL + `
	}, (p.ts, p.id)) AS pred`

// metricPointsWithPredecessorsCTE derives one or more metric groups, adding
// the immediately preceding point only for represented cumulative source
// series whose delta derivation uses lag(). Gauge, delta, and cumulative
// non-monotonic Sum series stay window-only. Placeholders: the first %s takes
// the VALUES rows built by predecessorWindowArgs, the second an optional
// target-series filter (metricSeriesScopeSQL, or "" for none); the filter's
// arguments and then the scan bounds follow, as predecessorWindowArgs orders them.
var metricPointsWithPredecessorsCTE = `
WITH requested(request_index, service_name, metric_name, from_ns, to_ns) AS (VALUES %s),
target_series AS (
	SELECT r.request_index, make_timestamp_ns(r.from_ns) AS from_ts, make_timestamp_ns(r.to_ns) AS to_ts,
		s.series_key, s.metric_type, s.temporality, s.is_monotonic,
		s.attributes::VARCHAR AS attrs_json
	FROM requested r
	JOIN metric_series s USING (service_name, metric_name)
	WHERE TRUE%s
),
window_points AS (
	SELECT
		s.request_index, p.id, p.series_key, p.ts, p.start_ts,
		coalesce(p.value_double, cast(p.value_int AS DOUBLE)) AS value,
		cast(p.count AS DOUBLE) AS count, p.sum, p.min, p.max, ` + pointBucketsSQL + ` AS buckets,
		s.metric_type, s.temporality, s.is_monotonic, s.attrs_json
	FROM metric_points p
	JOIN target_series s USING (series_key)
	WHERE p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?)
		AND p.ts >= s.from_ts AND p.ts < s.to_ts
),
represented_series AS (
	SELECT DISTINCT request_index, series_key FROM window_points
	WHERE ` + predecessorRequiredSQL + `
),
recent_predecessors AS (
	SELECT s.request_index, p.series_key, ` + predecessorAggregateSQL + `
	FROM metric_points p
	JOIN target_series s USING (series_key)
	JOIN represented_series r USING (request_index, series_key)
	WHERE p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?) AND p.ts < s.from_ts
	GROUP BY s.request_index, p.series_key
),
missing_predecessors AS (
	SELECT request_index, series_key FROM represented_series
	ANTI JOIN recent_predecessors USING (request_index, series_key)
),
older_predecessors AS (
	SELECT s.request_index, p.series_key, ` + predecessorAggregateSQL + `
	FROM metric_points p
	JOIN target_series s USING (series_key)
	JOIN missing_predecessors m USING (request_index, series_key)
	WHERE p.ts < make_timestamp_ns(?)
	GROUP BY s.request_index, p.series_key
),
points AS (
	SELECT * FROM window_points
	UNION ALL
	SELECT q.request_index, q.pred.id, q.series_key, q.pred.ts, q.pred.start_ts, q.pred.value, q.pred.count,
		q.pred.sum, q.pred.min, q.pred.max, q.pred.buckets, s.metric_type, s.temporality, s.is_monotonic, s.attrs_json
	FROM (
		SELECT * FROM recent_predecessors
		UNION ALL
		SELECT * FROM older_predecessors
	) q
	JOIN target_series s USING (request_index, series_key)
),
` + metricDerivedFormula

var metricPointsWithPredecessorsQuery = metricPointsWithPredecessorsCTE + `
SELECT
	request_index, id, series_key, ts, attrs_json, metric_type,
	CASE
		WHEN metric_type IN ` + distributionTypesSQL + ` THEN
			CASE WHEN sum_delta IS NULL OR count_delta IS NULL OR count_delta <= 0 THEN 0
			     ELSE sum_delta / count_delta END
		ELSE scalar_value
	END AS out_value,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN NULL ELSE scalar_cumulative END AS out_cumulative,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN count_delta ELSE NULL END AS out_count,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN count_cumulative ELSE NULL END AS out_count_cumulative,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN sum_delta ELSE NULL END AS out_sum,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN sum_cumulative ELSE NULL END AS out_sum_cumulative,
	min, max
FROM derived
ORDER BY request_index, ts
`

// predecessorWindowArgs renders metricPointsWithPredecessorsCTE's VALUES rows
// and its placeholder arguments. The window bounds are repeated as constants
// because DuckDB prunes row groups only for constant filters, not for the
// per-request bounds joined in from target_series. A series missing from
// recent_predecessors has no observation at or after the lookback start, so
// the older probe can stop there. scopeArgs bind the optional target-series
// filter, which sits between the VALUES rows and the scan bounds.
func predecessorWindowArgs(windows []MetricPointWindow, scopeArgs ...any) (string, []any) {
	values := make([]string, len(windows))
	args := make([]any, 0, len(windows)*5+len(scopeArgs)+5)
	minFrom, maxFrom, maxTo := windows[0].From, windows[0].From, windows[0].To
	for i, window := range windows {
		values[i] = "(?, ?, ?, ?, ?)"
		args = append(args, i, window.ServiceName, window.MetricName, timestampNanos(window.From), timestampNanos(window.To))
		if window.From.Before(minFrom) {
			minFrom = window.From
		}
		if window.From.After(maxFrom) {
			maxFrom = window.From
		}
		if window.To.After(maxTo) {
			maxTo = window.To
		}
	}
	lookbackFrom := timestampNanos(minFrom.Add(-metricPredecessorLookback))
	args = append(args, scopeArgs...)
	args = append(args,
		timestampNanos(minFrom), timestampNanos(maxTo),
		lookbackFrom, timestampNanos(maxFrom),
		lookbackFrom)
	return strings.Join(values, ","), args
}

// DuckDB reserves the int64 extremes for ±infinity, so finite TIMESTAMP_NS
// values stop one short of them.
const (
	minFiniteTimestampNanos = math.MinInt64 + 2
	maxFiniteTimestampNanos = math.MaxInt64 - 1
)

// timestampNanos clamps to TIMESTAMP_NS's finite range because UnixNano is
// undefined outside it, and GraphQL callers may pass arbitrarily wide windows.
func timestampNanos(t time.Time) int64 {
	if t.Before(time.Unix(0, minFiniteTimestampNanos)) {
		return minFiniteTimestampNanos
	}
	if t.After(time.Unix(0, maxFiniteTimestampNanos)) {
		return maxFiniteTimestampNanos
	}
	return t.UnixNano()
}

// MetricPointWindow identifies one metric group and the newly committed time
// range whose derived points a broadcaster needs.
type MetricPointWindow struct {
	ServiceName string
	MetricName  string
	From        time.Time
	To          time.Time
}

// MetricPoints returns every data point across every attribute-series of the
// (serviceName, metricName) pair within [from, to), ordered by timestamp,
// with cumulative/delta values derived at query time.
func (s *Storage) MetricPoints(ctx context.Context, serviceName, metricName string, from, to time.Time) (points []DerivedPoint, err error) {
	ctx, span := startStorageSpan(ctx, "storage.MetricPoints")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_points", started, err) }()
	return s.queryMetricPoints(ctx, metricPointsQuery, serviceName, metricName, from, to)
}

// MetricPointsWithPredecessors returns the requested points plus at most one
// older point for each represented cumulative source series that needs lag().
func (s *Storage) MetricPointsWithPredecessors(ctx context.Context, serviceName, metricName string, from, to time.Time) (points []DerivedPoint, err error) {
	ctx, span := startStorageSpan(ctx, "storage.MetricPointsWithPredecessors")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_points", started, err) }()
	result, err := s.queryMetricPointsWithPredecessors(ctx, []MetricPointWindow{{
		ServiceName: serviceName, MetricName: metricName, From: from, To: to,
	}})
	if err != nil {
		return nil, err
	}
	if result[0] == nil {
		return []DerivedPoint{}, nil
	}
	return result[0], nil
}

// MetricPointsWithPredecessorsBatch derives multiple metric groups in one SQL
// statement, avoiding one parse/plan/execute cycle per group in an OTLP batch.
func (s *Storage) MetricPointsWithPredecessorsBatch(ctx context.Context, windows []MetricPointWindow) (result [][]DerivedPoint, err error) {
	if len(windows) == 0 {
		return [][]DerivedPoint{}, nil
	}
	ctx, span := startStorageSpan(ctx, "storage.MetricPointsWithPredecessorsBatch", attribute.Int("storage.batch.metric_count", len(windows)))
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_points_batch", started, err) }()
	return s.queryMetricPointsWithPredecessors(ctx, windows)
}

func (s *Storage) queryMetricPointsWithPredecessors(ctx context.Context, windows []MetricPointWindow) ([][]DerivedPoint, error) {
	values, args := predecessorWindowArgs(windows)
	rows, err := s.DB().QueryContext(ctx, fmt.Sprintf(metricPointsWithPredecessorsQuery, values, ""), args...)
	if err != nil {
		return nil, fmt.Errorf("storage: query metric points batch: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := make([][]DerivedPoint, len(windows))
	for rows.Next() {
		var (
			requestIndex                                              int
			id                                                        duckdb.UUID
			seriesKey                                                 uint64
			ts                                                        time.Time
			attrsRaw                                                  *string
			metricType                                                string
			value, cumulative, count, countCum, sum, sumCum, min, max sql.NullFloat64
		)
		if err := rows.Scan(&requestIndex, &id, &seriesKey, &ts, &attrsRaw, &metricType, &value, &cumulative, &count, &countCum, &sum, &sumCum, &min, &max); err != nil {
			return nil, fmt.Errorf("storage: scan metric point batch: %w", err)
		}
		attrs, err := decodeAttrs(attrsRaw)
		if err != nil {
			return nil, err
		}
		result[requestIndex] = append(result[requestIndex], DerivedPoint{
			ID: uuid.UUID(id), SeriesKey: seriesKey, TS: ts, Type: metricType,
			Value: nullFloatPtr(value), Cumulative: nullFloatPtr(cumulative),
			Count: nullFloatPtr(count), CountCumulative: nullFloatPtr(countCum),
			Sum: nullFloatPtr(sum), SumCumulative: nullFloatPtr(sumCum),
			Min: nullFloatPtr(min), Max: nullFloatPtr(max), Attributes: attrs,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: iterate metric points batch: %w", err)
	}
	return result, nil
}

func (s *Storage) queryMetricPoints(ctx context.Context, query string, args ...any) ([]DerivedPoint, error) {
	rows, err := s.DB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("storage: query metric points: %w", err)
	}
	defer func() { _ = rows.Close() }()

	points := make([]DerivedPoint, 0)
	for rows.Next() {
		var (
			id                                                        duckdb.UUID
			seriesKey                                                 uint64
			ts                                                        time.Time
			attrsRaw                                                  *string
			metricType                                                string
			value, cumulative, count, countCum, sum, sumCum, min, max sql.NullFloat64
		)
		if err := rows.Scan(&id, &seriesKey, &ts, &attrsRaw, &metricType, &value, &cumulative, &count, &countCum, &sum, &sumCum, &min, &max); err != nil {
			return nil, fmt.Errorf("storage: scan metric point: %w", err)
		}
		attrs, err := decodeAttrs(attrsRaw)
		if err != nil {
			return nil, err
		}
		points = append(points, DerivedPoint{
			ID:              uuid.UUID(id),
			SeriesKey:       seriesKey,
			TS:              ts,
			Type:            metricType,
			Value:           nullFloatPtr(value),
			Cumulative:      nullFloatPtr(cumulative),
			Count:           nullFloatPtr(count),
			CountCumulative: nullFloatPtr(countCum),
			Sum:             nullFloatPtr(sum),
			SumCumulative:   nullFloatPtr(sumCum),
			Min:             nullFloatPtr(min),
			Max:             nullFloatPtr(max),
			Attributes:      attrs,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: iterate metric points: %w", err)
	}

	return points, nil
}

// metricLatestValueQuery reuses metricDerivedFormula's exact per-series delta
// derivation (so this can never silently drift from what MetricPoints
// returns for the same row) but restricts the `points` CTE to the group's
// single most-recently-active series and only that series' last two raw
// observations — enough rows for the derivation's lag() to resolve
// correctly (a series' points are never interleaved with another's under
// the same series_key) while staying O(1) per metric instead of re-deriving
// the group's entire retained history — the cost issue #162 exists to avoid
// paying at list-render time for every metric on the page.
//
// A baseline observation (nothing to derive a delta against yet) and a
// distribution window with zero/unresolved count both collapse to the same
// SQL NULL here — the metrics list only needs "is there a meaningful number
// to show," not the more detailed distinction MetricPoints' separate
// Value/Count nullability preserves for full history browsing.
var metricLatestValueQuery = `
WITH target AS (
	SELECT series_key FROM metric_series
	WHERE service_name = ? AND metric_name = ?
	ORDER BY last_seen DESC
	LIMIT 1
),
points AS (
	SELECT
		0 AS request_index,
		p.id, p.series_key, p.ts, p.start_ts,
		coalesce(p.value_double, cast(p.value_int AS DOUBLE)) AS value,
		cast(p.count AS DOUBLE) AS count, p.sum, p.min, p.max, ` + pointBucketsSQL + ` AS buckets,
		s.metric_type, s.temporality, s.is_monotonic, s.attributes::VARCHAR AS attrs_json
	FROM metric_points p
	JOIN metric_series s USING (series_key)
	WHERE p.series_key = (SELECT series_key FROM target)
	ORDER BY p.ts DESC
	LIMIT 2
),
` + metricDerivedFormula + `
SELECT
	CASE
		WHEN metric_type IN ` + distributionTypesSQL + ` THEN
			CASE WHEN sum_delta IS NULL OR count_delta IS NULL OR count_delta <= 0 THEN NULL
			     ELSE sum_delta / count_delta END
		ELSE scalar_value
	END AS out_value
FROM derived
ORDER BY ts DESC
LIMIT 1
`

// LatestValue returns the derived value of the most recent observation from
// a (service, metric) group's most-recently-active series — the metrics
// list's cheap glance column (see internal/graphql's Metric.latestValue).
// Returns (nil, nil) when the group has no series/points at all, or its
// latest observation has no meaningful value yet (see metricLatestValueQuery's
// doc comment).
func (s *Storage) LatestValue(ctx context.Context, serviceName, metricName string) (value *float64, err error) {
	ctx, span := startStorageSpan(ctx, "storage.LatestValue")
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_latest_value", started, err) }()
	var latest sql.NullFloat64
	err = s.DB().QueryRowContext(ctx, metricLatestValueQuery, serviceName, metricName).Scan(&latest)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("storage: query metric latest value: %w", err)
	}
	return nullFloatPtr(latest), nil
}

func nullFloatPtr(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	f := v.Float64
	return &f
}
