package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
)

// AggregatePoint is one time-bucketed, cross-series-summed observation —
// the facet-aggregated counterpart to DerivedPoint. Unlike DerivedPoint it
// carries no Cumulative field: a running total only makes sense per series,
// not summed across a facet group over time (see docs/design/duckdb-storage.md
// and the task this implements). Value is the sum of each series' sample mean
// for Gauge metrics, the scalar delta sum for Sum metrics, or the
// summed-sum/summed-count mean for distributions; Count/Sum mirror the
// per-bucket summed deltas for distributions (nil for Gauge/Sum); Min/Max are
// the per-bucket min/max across every contributing series. P50/P95/P99 are
// Histogram/ExponentialHistogram estimates from the bucket's merged
// delta-derived bucket counts (see metricAggregatePercentiles); nil for other
// types, for a bucket without observations, and unless requested.
type AggregatePoint struct {
	TS    time.Time
	Value *float64
	Count *float64
	Sum   *float64
	Min   *float64
	Max   *float64
	P50   *float64
	P95   *float64
	P99   *float64
}

// AggregateSeries is every point sharing one facet group's attribute values,
// e.g. groupBy ["region"] with GroupValues ["us-east"].
type AggregateSeries struct {
	GroupValues []string
	Points      []AggregatePoint
}

// metricAggregateTargetBuckets is the number of buckets auto-bucketing aims
// for across a metric's actual data extent — see MetricAggregate's doc
// comment on why this must be measured against real data, not a fixed
// fallback window.
const metricAggregateTargetBuckets = 150

// MetricAggregate sums metricDerivedFormula's per-series derivation (deltas
// already resolved per attribute-series — counter resets included, see
// metricDerivedFormula's doc comment) into one bucketed, per-facet-group
// series. Levels — Gauge samples and cumulative non-monotonic Sums
// (UpDownCounters such as go.goroutine.count, whose derived value is the raw
// level) — are averaged over time per underlying series before those series
// are summed, so a wider bucket does not inflate an instantaneous value merely
// because it contains more samples. Delta and cumulative monotonic Sums are
// interval values and are summed.
// This is the fix for the chart's facet view concatenating raw points from
// every underlying series instead of summing them: summing must happen AFTER
// the per-series delta derivation, never before, or a counter reset in one
// series would corrupt the group's total.
//
// bucket == 0 means "auto": the bucket width is derived from the (service,
// metric) pair's actual min/max timestamp within [from, to) rather than a
// fixed assumption about the query window (e.g. the full retention period),
// which for a short-lived metric queried over a long/unbounded window would
// collapse every point into a handful of giant buckets. See
// metricAggregateAutoBucket. bucket < 0 is still an error.
//
// groupBy attribute values are read from metric_series.attributes (via the
// derived CTE's attrs_json passthrough); a series missing a groupBy key
// contributes to the "" (empty string) group for that key, so "missing
// attribute" groups cleanly instead of silently dropping the series.
//
// Bucket boundaries come from DuckDB's time_bucket, which — confirmed
// empirically against this driver — operates directly on TIMESTAMP_NS
// without truncating precision, so no epoch-arithmetic fallback is needed.
//
// A bucket+group row is dropped when scalar_value/count_delta/sum_delta are
// ALL NULL — the group-wide equivalent of MetricResolver.filteredPoints's
// "drop baseline-only rows" filter (Value/Count nil). Min/Max deliberately
// don't gate the drop: unlike value/count/sum they are raw passthrough, not
// delta-derived, so a bucket containing only a series' very first
// observation still has a real min/max worth keeping even though it has no
// delta yet.
//
// search uses the metrics list grammar (metricSearchSQL), but scopes series
// rather than groups: only series matching every condition contribute, and
// free text keeps its metric-name substring meaning. Auto-bucketing measures
// the extent of those series only. An empty search scopes nothing.
//
// percentiles opts into P50/P95/P99, which need a second pass over the
// histogram points (see metricAggregatePercentiles); without it they stay nil.
func (s *Storage) MetricAggregate(ctx context.Context, serviceName, metricName string, groupBy []string, bucket time.Duration, from, to time.Time, search string, percentiles bool) (series []AggregateSeries, err error) {
	ctx, span := startStorageSpan(ctx, "storage.MetricAggregate",
		attribute.Int("metric.group_by.count", len(groupBy)), attribute.Int64("metric.bucket_ms", bucket.Milliseconds()))
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_aggregate", started, err) }()
	if bucket < 0 {
		return nil, errors.New("storage: MetricAggregate requires a non-negative bucket duration")
	}
	if bucket == 0 {
		auto, err := s.metricAggregateAutoBucket(ctx, serviceName, metricName, from, to, search)
		if err != nil {
			return nil, err
		}
		bucket = auto
	}

	// An empty groupBy is one whole-metric group. The SQL always carries at
	// least one group column, so it groups by a constant that the scan drops.
	columnCount := max(1, len(groupBy))
	groupCols := make([]string, columnCount)
	groupOrdinals := make([]string, columnCount)
	selectGroupCols := make([]string, columnCount)
	for i := range columnCount {
		groupCols[i] = fmt.Sprintf("group_%d", i+1)
		// Column 1 is the bucket; group columns follow at 2..columnCount+1.
		groupOrdinals[i] = fmt.Sprintf("%d", i+2)
		selectGroupCols[i] = fmt.Sprintf("COALESCE(attrs_json::JSON->>?, '') AS %s", groupCols[i])
		if i >= len(groupBy) {
			selectGroupCols[i] = "'' AS " + groupCols[i]
		}
	}
	groupColList := strings.Join(groupCols, ", ")

	scope, scopeArgs := metricSeriesScopeSQL(search, "s.series_key")
	values, cteArgs := predecessorWindowArgs([]MetricPointWindow{{
		ServiceName: serviceName, MetricName: metricName, From: from, To: to,
	}}, scopeArgs...)
	query := fmt.Sprintf(metricPointsWithPredecessorsCTE, values, scope) + `,
per_series_bucket AS (
	SELECT
		time_bucket(?::BIGINT * INTERVAL '1 second', ts) AS bucket,
		` + strings.Join(selectGroupCols, ",\n\t\t") + `,
		series_key,
		max(metric_type) AS metric_type,
		CASE WHEN max(metric_type) = 'Gauge'
			OR (max(metric_type) = 'Sum' AND max(temporality) = 'cumulative' AND NOT coalesce(bool_or(is_monotonic), false))
			THEN avg(scalar_value) ELSE sum(scalar_value) END AS scalar_value,
		sum(count_delta) AS count_sum,
		sum(sum_delta) AS sum_sum,
		min(min) AS min_min,
		max(max) AS max_max
	FROM derived
	WHERE ts >= make_timestamp_ns(?)
	GROUP BY 1, ` + strings.Join(groupOrdinals, ", ") + `, series_key
),
aggregated AS (
	SELECT
		bucket, ` + groupColList + `,
		max(metric_type) AS metric_type,
		sum(scalar_value) AS scalar_value_sum,
		sum(count_sum) AS count_sum,
		sum(sum_sum) AS sum_sum,
		min(min_min) AS min_min,
		max(max_max) AS max_max
	FROM per_series_bucket
	GROUP BY bucket, ` + groupColList + `
	HAVING NOT (scalar_value_sum IS NULL AND count_sum IS NULL AND sum_sum IS NULL)
)
SELECT
	bucket, ` + groupColList + `,
	CASE
		WHEN metric_type IN ` + distributionTypesSQL + ` THEN
			CASE WHEN count_sum IS NULL OR count_sum <= 0 THEN 0 ELSE sum_sum / count_sum END
		ELSE scalar_value_sum
	END AS out_value,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN count_sum ELSE NULL END AS out_count,
	CASE WHEN metric_type IN ` + distributionTypesSQL + ` THEN sum_sum ELSE NULL END AS out_sum,
	min_min, max_max, metric_type
FROM aggregated
ORDER BY ` + groupColList + `, bucket
`

	args := make([]any, 0, len(cteArgs)+2+len(groupBy))
	args = append(args, cteArgs...)
	bucketSeconds := int64(bucket / time.Second)
	args = append(args, bucketSeconds)
	for _, k := range groupBy {
		args = append(args, k)
	}
	args = append(args, timestampNanos(from))

	rows, err := s.DB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("storage: query metric aggregate: %w", err)
	}
	defer func() { _ = rows.Close() }()

	// seriesByKey preserves first-seen order (matching the SQL's ORDER BY
	// group values) while letting rows for the same group land in the same
	// AggregateSeries even though SQL emits one row per (group, bucket).
	seriesByKey := make(map[string]*AggregateSeries)
	order := make([]string, 0)
	// histogramPoints indexes buckets eligible for percentiles by
	// (group, bucket), since those come from a second, Go-side pass.
	histogramPoints := make(map[aggregateBucketKey]*AggregatePoint)
	type pointRef struct {
		key   string
		index int
	}
	var histogramRefs []pointRef

	for rows.Next() {
		var (
			ts                            time.Time
			groupValues                   = make([]any, columnCount)
			groupValuesScan               = make([]any, columnCount)
			value, count, sum, minV, maxV sql.NullFloat64
			metricType                    string
		)
		for i := range groupValues {
			groupValuesScan[i] = &groupValues[i]
		}
		dest := append([]any{&ts}, groupValuesScan...)
		dest = append(dest, &value, &count, &sum, &minV, &maxV, &metricType)
		if err := rows.Scan(dest...); err != nil {
			return nil, fmt.Errorf("storage: scan metric aggregate: %w", err)
		}

		values := make([]string, len(groupBy))
		for i := range values {
			values[i], _ = groupValues[i].(string)
		}
		key := strings.Join(values, "\x00")

		series, ok := seriesByKey[key]
		if !ok {
			series = &AggregateSeries{GroupValues: values}
			seriesByKey[key] = series
			order = append(order, key)
		}
		series.Points = append(series.Points, AggregatePoint{
			TS:    ts,
			Value: nullFloatPtr(value),
			Count: nullFloatPtr(count),
			Sum:   nullFloatPtr(sum),
			Min:   nullFloatPtr(minV),
			Max:   nullFloatPtr(maxV),
		})
		if percentiles && (metricType == "Histogram" || metricType == "ExponentialHistogram") {
			histogramRefs = append(histogramRefs, pointRef{key: key, index: len(series.Points) - 1})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: iterate metric aggregate: %w", err)
	}

	if len(histogramRefs) > 0 {
		for _, ref := range histogramRefs {
			point := &seriesByKey[ref.key].Points[ref.index]
			histogramPoints[aggregateBucketKey{group: ref.key, bucket: point.TS.UnixNano()}] = point
		}
		accumulators, err := s.metricAggregatePercentiles(ctx, serviceName, metricName, groupBy, bucketSeconds, from, to, search)
		if err != nil {
			return nil, err
		}
		for key, accumulator := range accumulators {
			if point := histogramPoints[key]; point != nil {
				point.P50 = accumulator.quantile(0.50)
				point.P95 = accumulator.quantile(0.95)
				point.P99 = accumulator.quantile(0.99)
			}
		}
	}

	out := make([]AggregateSeries, 0, len(order))
	for _, key := range order {
		out = append(out, *seriesByKey[key])
	}
	return out, nil
}

type aggregateBucketKey struct {
	group  string
	bucket int64
}

// metricAggregatePercentiles merges Histogram/ExponentialHistogram bucket
// counts per (group, time bucket) with the same per-series delta derivation
// and accumulator MetricDistributionStats uses, so a bucket's percentiles
// equal that query's over the bucket's window. Bucket counts cannot be summed
// in SQL the way count/sum are, hence this second pass over the same points.
// previous carries across bucket boundaries: a cumulative point is always
// differenced against its series' immediately preceding point.
func (s *Storage) metricAggregatePercentiles(ctx context.Context, serviceName, metricName string, groupBy []string, bucketSeconds int64, from, to time.Time, search string) (map[aggregateBucketKey]*distributionAccumulator, error) {
	scope, scopeArgs := metricSeriesScopeSQL(search, "series_key")
	query := metricDistributionPointsQuery(len(groupBy), false, scope, true)
	args := append(metricDistributionPointsArgs(serviceName, metricName, scopeArgs, from, to, groupBy), bucketSeconds)
	rows, err := s.DB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("storage: query metric aggregate percentiles: %w", err)
	}
	defer func() { _ = rows.Close() }()

	accumulators := make(map[aggregateBucketKey]*distributionAccumulator)
	var previous *histogramPoint
	for rows.Next() {
		point, err := scanHistogramPoint(rows, len(groupBy), false, true)
		if err != nil {
			return nil, err
		}
		if point.inWindow {
			key := aggregateBucketKey{group: strings.Join(point.groupValues, "\x00"), bucket: point.bucket.UnixNano()}
			accumulator := accumulators[key]
			if accumulator == nil {
				accumulator = newDistributionAccumulator()
				accumulators[key] = accumulator
			}
			accumulator.add(point, previous, pointCounts(point))
		}
		previous = point
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: iterate metric aggregate percentiles: %w", err)
	}
	return accumulators, nil
}

// metricAggregateAutoBucket picks a bucket width targeting roughly
// metricAggregateTargetBuckets buckets across the (service, metric) pair's
// actual data extent within [from, to) — never the requested window itself,
// since "all time" queries have no fixed width to divide by. An empty extent
// (no points in range) or a single-instant extent (min == max) has nothing
// to divide, so it falls back to the smallest bucket, 1 second.
func (s *Storage) metricAggregateAutoBucket(ctx context.Context, serviceName, metricName string, from, to time.Time, search string) (time.Duration, error) {
	var minTS, maxTS sql.NullTime
	scope, scopeArgs := metricSeriesScopeSQL(search, "s.series_key")
	args := append([]any{serviceName, metricName}, scopeArgs...)
	// Bind clamped nanoseconds: GraphQL windows can exceed TIMESTAMP range,
	// and JSON search expressions re-bind time.Time as TIMESTAMPTZ.
	args = append(args, timestampNanos(from), timestampNanos(to))
	err := s.DB().QueryRowContext(ctx, `
		SELECT min(p.ts), max(p.ts)
		FROM metric_points p
		JOIN metric_series s USING (series_key)
		WHERE s.service_name = ? AND s.metric_name = ?`+scope+` AND p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?)
	`, args...).Scan(&minTS, &maxTS)
	if err != nil {
		return 0, fmt.Errorf("storage: query metric aggregate auto-bucket extent: %w", err)
	}
	if !minTS.Valid || !maxTS.Valid {
		return time.Second, nil
	}
	span := maxTS.Time.Sub(minTS.Time)
	if bucket := span / metricAggregateTargetBuckets; bucket > time.Second {
		return bucket, nil
	}
	return time.Second, nil
}
