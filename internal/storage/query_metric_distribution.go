package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
)

// DistributionStats summarizes all histogram observations whose export
// timestamps fall in one metric window. Percentiles are estimates from the
// retained buckets; they are never averages of per-point percentiles.
type DistributionStats struct {
	Count int64
	Mean  *float64
	Min   *float64
	Max   *float64
	P50   *float64
	P90   *float64
	P95   *float64
	P99   *float64
}

// DistributionStatsSeries is one breakdown group's window-wide histogram
// statistics. GroupValues follows the caller's groupBy order.
type DistributionStatsSeries struct {
	GroupValues []string
	Attributes  map[string]any
	Stats       DistributionStats
}

type histogramPoint struct {
	seriesKey                      uint64
	inWindow                       bool
	temporality                    string
	startTS                        sql.NullTime
	count                          sql.Null[uint64]
	sum, min, max                  sql.NullFloat64
	layoutHash                     sql.Null[uint64]
	kind                           string
	bounds                         []float64
	scale                          sql.NullInt64
	zeroThreshold                  sql.NullFloat64
	bucketCounts                   []uint64
	zeroCount                      sql.Null[uint64]
	positiveOffset, negativeOffset sql.NullInt64
	positiveCounts, negativeCounts []uint64
	groupValues                    []string
	groupAttributes                map[string]any
	groupAttributesRaw             string
	bucket                         time.Time
}

type distributionBucket struct {
	low, high   float64
	count       float64
	logarithmic bool
}

type distributionAccumulator struct {
	buckets              []distributionBucket
	totalCount, totalSum float64
	sumComplete          bool
	minValue, maxValue   *float64
}

func newDistributionAccumulator() *distributionAccumulator {
	return &distributionAccumulator{sumComplete: true}
}

// MetricDistributionStats returns window-wide statistics for Histogram and
// ExponentialHistogram metrics, split by the requested point attributes.
// Each underlying series is delta-derived independently before its buckets
// are merged into a breakdown group. Summary quantiles cannot be merged
// across points or attribute series, so Summary intentionally returns no
// groups. A nil groupBy groups by the complete point-attribute map (the UI's
// All view); an empty non-nil groupBy produces one group. search scopes the
// contributing series exactly as MetricAggregate's does.
func (s *Storage) MetricDistributionStats(ctx context.Context, serviceName, metricName string, groupBy []string, from, to time.Time, search string) (_ []DistributionStatsSeries, err error) {
	ctx, span := startStorageSpan(ctx, "storage.MetricDistributionStats")
	span.SetAttributes(attribute.Int("metric.group_by.count", len(groupBy)))
	defer func() { endStorageSpan(span, err) }()
	started := time.Now()
	defer func() { s.recordQuery(ctx, "query_metric_distribution_stats", started, err) }()

	fullAttributes := groupBy == nil
	scope, scopeArgs := metricSeriesScopeSQL(search, "series_key")
	query := metricDistributionPointsQuery(len(groupBy), fullAttributes, scope, false)
	args := metricDistributionPointsArgs(serviceName, metricName, scopeArgs, from, to, groupBy)
	rows, err := s.DB().QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("storage: query metric distribution stats: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var previous *histogramPoint
	accumulators := make(map[string]*distributionAccumulator)
	valuesByKey := make(map[string][]string)
	attributesByKey := make(map[string]map[string]any)
	attributesBySeries := make(map[uint64]map[string]any)
	for rows.Next() {
		point, scanErr := scanHistogramPoint(rows, len(groupBy), fullAttributes, false)
		if scanErr != nil {
			return nil, scanErr
		}
		if !point.inWindow {
			previous = point
			continue
		}
		if fullAttributes {
			attributes, ok := attributesBySeries[point.seriesKey]
			if !ok {
				if err := json.Unmarshal([]byte(point.groupAttributesRaw), &attributes); err != nil {
					return nil, fmt.Errorf("storage: decode metric distribution attributes: %w", err)
				}
				attributesBySeries[point.seriesKey] = attributes
			}
			point.groupAttributes = attributes
		}

		groupIdentity := any(point.groupValues)
		if fullAttributes {
			groupIdentity = point.groupAttributes
		}
		keyRaw, _ := json.Marshal(groupIdentity)
		key := string(keyRaw)
		accumulator := accumulators[key]
		if accumulator == nil {
			accumulator = newDistributionAccumulator()
			accumulators[key] = accumulator
			valuesByKey[key] = append([]string(nil), point.groupValues...)
			attributesByKey[key] = point.groupAttributes
		}
		accumulator.add(point, previous)
		previous = point
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("storage: iterate metric distribution stats: %w", err)
	}
	result := make([]DistributionStatsSeries, 0, len(accumulators))
	for key, accumulator := range accumulators {
		stats := accumulator.stats()
		if stats == nil {
			continue
		}
		result = append(result, DistributionStatsSeries{
			GroupValues: valuesByKey[key], Attributes: attributesByKey[key], Stats: *stats,
		})
	}
	sort.Slice(result, func(i, j int) bool {
		if fullAttributes {
			left, _ := json.Marshal(result[i].Attributes)
			right, _ := json.Marshal(result[j].Attributes)
			return string(left) < string(right)
		}
		return strings.Join(result[i].GroupValues, "\x00") < strings.Join(result[j].GroupValues, "\x00")
	})
	return result, nil
}

// add accumulates what point adds to the window. A cumulative point adds the
// growth since previous, the row read just before it: its count and sum by
// the rule metricDerivedFormula's count_delta and sum_delta follow, so the
// statistics always describe the observations the derived points do, and its
// buckets when differenceBuckets can subtract them.
func (a *distributionAccumulator) add(point, previous *histogramPoint) {
	count := nullableUint64Float(point.count)
	sum := nullableFloat(point.sum)
	layout, counts := point, pointCounts(point)
	if point.temporality == "cumulative" {
		if previous == nil || previous.seriesKey != point.seriesKey {
			return
		}
		// A restarted stream is taken whole whatever layout it comes back
		// with: an SDK starts over at its finest exponential scale.
		reset := point.startTS.Valid && previous.startTS.Valid && !point.startTS.Time.Equal(previous.startTS.Time)
		reset = reset || point.count.Valid && previous.count.Valid && point.count.V < previous.count.V
		if !reset {
			var difference *histogramPoint
			var differenced []uint64
			difference, differenced, reset = differenceBuckets(point, previous)
			if !reset {
				count = subtractNullableUint64(point.count, previous.count)
				sum = subtractNullable(point.sum, previous.sum)
				layout, counts = difference, differenced
			}
		}
	}

	if count != nil && *count > 0 {
		a.totalCount += *count
	}
	if sum != nil {
		a.totalSum += *sum
	} else {
		a.sumComplete = false
	}
	// Min/max are independent reductions over the values carried by points in
	// the selected window. Unlike count, sum, and buckets, they are not
	// delta-derived for cumulative histograms.
	a.minValue = minPointer(a.minValue, nullableFloat(point.min))
	a.maxValue = maxPointer(a.maxValue, nullableFloat(point.max))
	if layout != nil {
		a.buckets = append(a.buckets, bucketsForPoint(layout, counts)...)
	}
}

func (a *distributionAccumulator) stats() *DistributionStats {
	if a.totalCount <= 0 {
		return nil
	}
	stats := &DistributionStats{Count: int64(a.totalCount)}
	if a.sumComplete {
		mean := a.totalSum / a.totalCount
		stats.Mean = &mean
	}
	stats.Min, stats.Max = a.minValue, a.maxValue
	stats.P50 = a.quantile(0.50)
	stats.P90 = a.quantile(0.90)
	stats.P95 = a.quantile(0.95)
	stats.P99 = a.quantile(0.99)
	return stats
}

// quantile is nil while the accumulator holds no observations, so an empty
// interval never reports a 0 percentile.
func (a *distributionAccumulator) quantile(q float64) *float64 {
	if a.totalCount <= 0 || len(a.buckets) == 0 {
		return nil
	}
	return histogramQuantile(a.buckets, q)
}

// metricDistributionPointsArgs binds metricDistributionPointsQuery's
// placeholders in order; a bucketed query appends its bucket width after.
func metricDistributionPointsArgs(serviceName, metricName string, scopeArgs []any, from, to time.Time, groupBy []string) []any {
	// Same recent-then-older predecessor probe as metricPointsWithPredecessorsCTE;
	// see metricPredecessorLookback.
	lookbackFrom := timestampNanos(from.Add(-metricPredecessorLookback))
	args := make([]any, 0, 8+len(scopeArgs)+len(groupBy))
	args = append(args, serviceName, metricName)
	args = append(args, scopeArgs...)
	// Bind clamped nanoseconds: GraphQL windows can exceed TIMESTAMP range,
	// and JSON search expressions re-bind time.Time as TIMESTAMPTZ.
	fromNanos, toNanos := timestampNanos(from), timestampNanos(to)
	args = append(args, fromNanos, toNanos, lookbackFrom, fromNanos, lookbackFrom)
	for _, key := range groupBy {
		args = append(args, key)
	}
	return args
}

// metricDistributionPointsQuery selects one metric's histogram points plus
// each represented cumulative series' predecessor. scope is an optional
// target-series filter from metricSeriesScopeSQL. bucketed appends each
// point's time_bucket, computed by DuckDB so its boundaries match
// MetricAggregate's.
func metricDistributionPointsQuery(groupCount int, fullAttributes bool, scope string, bucketed bool) string {
	groupColumns := make([]string, groupCount)
	for i := range groupColumns {
		groupColumns[i] = "coalesce(p.attrs_json::JSON->>?, '')"
	}
	groupSelect := ""
	if fullAttributes {
		groupSelect = ", coalesce(p.attrs_json, '{}')"
	} else if len(groupColumns) > 0 {
		groupSelect = ", " + strings.Join(groupColumns, ", ")
	}
	if bucketed {
		groupSelect += ", time_bucket(?::BIGINT * INTERVAL '1 second', p.ts)"
	}
	return `
WITH target_series AS (
	SELECT series_key, temporality, attributes::VARCHAR AS attrs_json FROM metric_series
	WHERE service_name = ? AND metric_name = ?
		AND metric_type IN ('Histogram', 'ExponentialHistogram')` + scope + `
), window_points AS (
	SELECT p.*, s.temporality, s.attrs_json, true AS in_window
	FROM metric_points p JOIN target_series s USING (series_key)
	WHERE p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?)
), represented_series AS (
	-- Only cumulative windows are differenced against a predecessor.
	SELECT DISTINCT series_key FROM window_points WHERE temporality = 'cumulative'
),
recent_predecessors AS (
	SELECT p.*, s.temporality, s.attrs_json, false AS in_window
	FROM metric_points p JOIN target_series s USING (series_key)
	JOIN represented_series r USING (series_key)
	WHERE p.ts >= make_timestamp_ns(?) AND p.ts < make_timestamp_ns(?)
	QUALIFY row_number() OVER (PARTITION BY p.series_key ORDER BY p.ts DESC, p.id DESC) = 1
),
older_predecessors AS (
	SELECT p.*, s.temporality, s.attrs_json, false AS in_window
	FROM metric_points p JOIN target_series s USING (series_key)
	JOIN (
		SELECT series_key FROM represented_series
		ANTI JOIN recent_predecessors USING (series_key)
	) r USING (series_key)
	WHERE p.ts < make_timestamp_ns(?)
	QUALIFY row_number() OVER (PARTITION BY p.series_key ORDER BY p.ts DESC, p.id DESC) = 1
),
points AS (
	SELECT * FROM window_points
	UNION ALL BY NAME
	SELECT * FROM recent_predecessors
	UNION ALL BY NAME
	SELECT * FROM older_predecessors
)
SELECT p.series_key, p.in_window, p.temporality, p.start_ts, p.count, p.sum, p.min, p.max,
	p.histogram_layout_hash, coalesce(l.kind, ''), l.explicit_bounds, l.scale, l.zero_threshold,
	p.bucket_counts, p.zero_count, p.positive_offset, p.positive_bucket_counts,
	p.negative_offset, p.negative_bucket_counts` + groupSelect + `
FROM points p LEFT JOIN histogram_layouts l ON l.layout_hash = p.histogram_layout_hash
ORDER BY p.series_key, p.ts, p.id`
}

func scanHistogramPoint(rows *sql.Rows, groupCount int, fullAttributes, bucketed bool) (*histogramPoint, error) {
	p := &histogramPoint{}
	var boundsRaw, bucketCountsRaw, positiveCountsRaw, negativeCountsRaw any
	groupValues := make([]any, groupCount)
	groupDest := make([]any, groupCount)
	for i := range groupValues {
		groupDest[i] = &groupValues[i]
	}
	dest := []any{&p.seriesKey, &p.inWindow, &p.temporality, &p.startTS, &p.count, &p.sum, &p.min, &p.max,
		&p.layoutHash, &p.kind, &boundsRaw, &p.scale, &p.zeroThreshold, &bucketCountsRaw,
		&p.zeroCount, &p.positiveOffset, &positiveCountsRaw, &p.negativeOffset, &negativeCountsRaw}
	var attributesRaw string
	if fullAttributes {
		dest = append(dest, &attributesRaw)
	}
	dest = append(dest, groupDest...)
	if bucketed {
		dest = append(dest, &p.bucket)
	}
	if err := rows.Scan(dest...); err != nil {
		return nil, fmt.Errorf("storage: scan metric distribution point: %w", err)
	}
	p.groupValues = make([]string, groupCount)
	for i, value := range groupValues {
		p.groupValues[i], _ = value.(string)
	}
	if fullAttributes {
		p.groupAttributesRaw = attributesRaw
	}
	var err error
	if p.bounds, err = float64List(boundsRaw); err != nil {
		return nil, err
	}
	if p.bucketCounts, err = uint64List(bucketCountsRaw); err != nil {
		return nil, err
	}
	if p.positiveCounts, err = uint64List(positiveCountsRaw); err != nil {
		return nil, err
	}
	if p.negativeCounts, err = uint64List(negativeCountsRaw); err != nil {
		return nil, err
	}
	return p, nil
}

func float64List(raw any) ([]float64, error) {
	if raw == nil {
		return nil, nil
	}
	values, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("storage: unexpected histogram bounds type %T", raw)
	}
	result := make([]float64, len(values))
	for i, value := range values {
		var ok bool
		result[i], ok = value.(float64)
		if !ok {
			return nil, fmt.Errorf("storage: unexpected histogram bound type %T", value)
		}
	}
	return result, nil
}

func uint64List(raw any) ([]uint64, error) {
	if raw == nil {
		return nil, nil
	}
	values, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("storage: unexpected histogram counts type %T", raw)
	}
	result := make([]uint64, len(values))
	for i, value := range values {
		var ok bool
		result[i], ok = value.(uint64)
		if !ok {
			return nil, fmt.Errorf("storage: unexpected histogram count type %T", value)
		}
	}
	return result, nil
}

func pointCounts(p *histogramPoint) []uint64 {
	if p.kind == "explicit" {
		return append([]uint64(nil), p.bucketCounts...)
	}
	counts := make([]uint64, 0, len(p.negativeCounts)+1+len(p.positiveCounts))
	counts = append(counts, p.negativeCounts...)
	counts = append(counts, p.zeroCount.V)
	counts = append(counts, p.positiveCounts...)
	return counts
}

func subtractCounts(current, previous []uint64) ([]uint64, bool) {
	if len(current) != len(previous) {
		return nil, false
	}
	result := make([]uint64, len(current))
	for i := range current {
		if current[i] < previous[i] {
			return nil, false
		}
		result[i] = current[i] - previous[i]
	}
	return result, true
}

// exponentialScaleLimit bounds the scales differenceBuckets and
// bucketsResetSQL compare, so that a bucket index shifted between two of them
// stays within 64 bits. The data model's scales lie well inside it.
const exponentialScaleLimit = 30

// differenceBuckets subtracts previous' buckets from point's. It returns the
// layout the difference is in, as a point bucketsForPoint can read, and the
// counts in pointCounts' order. The layout is nil when the buckets cannot be
// subtracted, and reset then tells why: true when the buckets describe the
// same ranges and point's cannot have grown out of previous', false when
// they do not describe the same ranges.
//
// A stream that follows the data model never loses observations from a
// bucket, raises its exponential scale or lowers its zero threshold without
// starting over: buckets cannot be split, and neither can a zero count. Such
// a point is the first of a restarted stream whose start timestamp and count
// do not show it. The Collector's cumulativetodelta processor and Prometheus
// read these the same way.
//
// Explicit histograms are compared when their bounds are equal. An
// exponential one is merged down to its successor's scale first: buckets of
// one scale map exactly into those of a lower one, so nothing is lost. An SDK
// lowers the scale of a cumulative stream to fit a wider range. When the
// successor has a larger zero threshold, both are brought to it by foldZero.
func differenceBuckets(point, previous *histogramPoint) (layout *histogramPoint, counts []uint64, reset bool) {
	if !point.layoutHash.Valid || !previous.layoutHash.Valid {
		return nil, nil, false
	}
	if point.kind != "exponential" || previous.kind != "exponential" {
		current, before := pointCounts(point), pointCounts(previous)
		if point.layoutHash.V != previous.layoutHash.V || len(current) != len(before) {
			return nil, nil, false
		}
		counts, ok := subtractCounts(current, before)
		if !ok {
			return nil, nil, true
		}
		return point, counts, false
	}
	if !point.scale.Valid || !previous.scale.Valid ||
		point.scale.Int64 < -exponentialScaleLimit || point.scale.Int64 > exponentialScaleLimit ||
		previous.scale.Int64 < -exponentialScaleLimit || previous.scale.Int64 > exponentialScaleLimit {
		return nil, nil, false
	}
	threshold, earlier := point.zeroThreshold.Float64, previous.zeroThreshold.Float64
	if !(threshold >= 0) || !(earlier >= 0) || math.IsInf(threshold, 1) {
		return nil, nil, false
	}
	if point.scale.Int64 > previous.scale.Int64 || threshold < earlier {
		return nil, nil, true
	}
	shift := uint64(previous.scale.Int64 - point.scale.Int64)
	result := *point
	current, before := *point, *previous
	if threshold != earlier {
		raised, cutoff := zeroFold(point.scale.Int64, threshold, previous, shift)
		result.zeroThreshold = sql.NullFloat64{Float64: raised, Valid: true}
		foldZero(&current, 0, cutoff)
		foldZero(&before, shift, cutoff)
	}
	if current.zeroCount.V < before.zeroCount.V {
		return nil, nil, true
	}
	side := func(current, before []uint64, offset, beforeOffset int64) ([]uint64, bool) {
		aligned, ok := alignCounts(before, beforeOffset, shift, offset, len(current))
		if !ok {
			return nil, false
		}
		return subtractCounts(current, aligned)
	}
	negative, ok := side(current.negativeCounts, before.negativeCounts,
		point.negativeOffset.Int64, previous.negativeOffset.Int64)
	if !ok {
		return nil, nil, true
	}
	positive, ok := side(current.positiveCounts, before.positiveCounts,
		point.positiveOffset.Int64, previous.positiveOffset.Int64)
	if !ok {
		return nil, nil, true
	}
	result.negativeCounts, result.positiveCounts = negative, positive
	counts = make([]uint64, 0, len(negative)+1+len(positive))
	counts = append(counts, negative...)
	counts = append(counts, current.zeroCount.V-before.zeroCount.V)
	counts = append(counts, positive...)
	return &result, counts, false
}

// zeroFold gives the zero bucket a point is compared with when it has a
// larger zero threshold than previous: its threshold, and the index below
// which buckets of scale are merged into it. The data model merges such
// histograms at the larger threshold, with every bucket that ends at or
// below it going into the zero bucket. The bucket at index i ends at
// 2^((i+1)/2^scale), so those are the buckets below floor(log2(threshold) *
// 2^scale). A threshold inside a bucket previous has observations in is
// raised to the end of that bucket, which is then merged too: previous
// cannot say which of them lie under the threshold. shift is how far
// previous' scale is above scale.
func zeroFold(scale int64, threshold float64, previous *histogramPoint, shift uint64) (float64, int64) {
	position := math.Log2(threshold) * math.Ldexp(1, int(scale))
	below := math.Floor(position)
	cutoff := int64(below)
	if position != below && occupiedAt(previous, shift, cutoff) {
		cutoff++
		base := math.Pow(2, math.Pow(2, -float64(scale)))
		// bucketsForPoint's bound, so the zero bucket ends where the next begins.
		threshold = math.Pow(base, float64(cutoff))
	}
	return threshold, cutoff
}

// occupiedAt reports whether p has observations in the bucket at index, on
// either side of zero, once its scale is lowered by shift.
func occupiedAt(p *histogramPoint, shift uint64, index int64) bool {
	side := func(counts []uint64, offset int64) bool {
		for i, count := range counts {
			if count != 0 && (offset+int64(i))>>shift == index {
				return true
			}
		}
		return false
	}
	return side(p.negativeCounts, p.negativeOffset.Int64) || side(p.positiveCounts, p.positiveOffset.Int64)
}

// foldZero moves the observations of p's buckets that land below cutoff,
// once its scale is lowered by shift, into its zero count.
func foldZero(p *histogramPoint, shift uint64, cutoff int64) {
	side := func(counts []uint64, offset int64) []uint64 {
		kept := append([]uint64(nil), counts...)
		for i, count := range kept {
			if (offset+int64(i))>>shift < cutoff {
				p.zeroCount.V += count
				kept[i] = 0
			}
		}
		return kept
	}
	p.negativeCounts = side(p.negativeCounts, p.negativeOffset.Int64)
	p.positiveCounts = side(p.positiveCounts, p.positiveOffset.Int64)
}

// alignCounts re-lays exponential bucket counts that start at index
// previousOffset as length buckets starting at index offset, at a scale
// shift lower. Buckets are matched by index rather than by array position
// because a point only carries the range of buckets it has observations
// in, and that range moves and grows between exports. Lowering the scale by
// one merges the buckets at indexes 2i and 2i+1 into index i. It reports
// false when an occupied bucket has no place in the target range.
func alignCounts(previous []uint64, previousOffset int64, shift uint64, offset int64, length int) ([]uint64, bool) {
	aligned := make([]uint64, length)
	for i, count := range previous {
		if count == 0 {
			continue
		}
		position := (previousOffset+int64(i))>>shift - offset
		if position < 0 || position >= int64(length) {
			return nil, false
		}
		aligned[position] += count
	}
	return aligned, true
}

func bucketsForPoint(p *histogramPoint, counts []uint64) []distributionBucket {
	if p.kind == "explicit" {
		if len(counts) != len(p.bounds)+1 {
			return nil
		}
		result := make([]distributionBucket, 0, len(counts))
		for i, count := range counts {
			if count == 0 {
				continue
			}
			low, high := math.Inf(-1), math.Inf(1)
			if i > 0 {
				low = p.bounds[i-1]
			}
			if i < len(p.bounds) {
				high = p.bounds[i]
			}
			if math.IsInf(low, -1) {
				if p.min.Valid {
					low = p.min.Float64
				} else {
					low = math.Min(0, high)
				}
			}
			if math.IsInf(high, 1) {
				if p.max.Valid {
					high = p.max.Float64
				} else {
					high = math.Max(0, low)
				}
			}
			result = append(result, distributionBucket{low: low, high: high, count: float64(count)})
		}
		return result
	}
	if p.kind != "exponential" || !p.scale.Valid {
		return nil
	}
	negativeLen := len(p.negativeCounts)
	if len(counts) != negativeLen+1+len(p.positiveCounts) {
		return nil
	}
	base := math.Pow(2, math.Pow(2, -float64(p.scale.Int64)))
	result := make([]distributionBucket, 0, len(counts))
	for i := 0; i < negativeLen; i++ {
		if counts[i] == 0 {
			continue
		}
		index := int64(p.negativeOffset.Int64) + int64(i)
		lowerMagnitude, upperMagnitude := math.Pow(base, float64(index)), math.Pow(base, float64(index+1))
		result = append(result, distributionBucket{low: -upperMagnitude, high: -lowerMagnitude, count: float64(counts[i]), logarithmic: true})
	}
	if zero := counts[negativeLen]; zero > 0 {
		threshold := p.zeroThreshold.Float64
		result = append(result, distributionBucket{low: -threshold, high: threshold, count: float64(zero)})
	}
	for i := range p.positiveCounts {
		count := counts[negativeLen+1+i]
		if count == 0 {
			continue
		}
		index := int64(p.positiveOffset.Int64) + int64(i)
		result = append(result, distributionBucket{low: math.Pow(base, float64(index)), high: math.Pow(base, float64(index+1)), count: float64(count), logarithmic: true})
	}
	return result
}

func histogramQuantile(buckets []distributionBucket, q float64) *float64 {
	var total float64
	low, high := math.Inf(1), math.Inf(-1)
	for _, bucket := range buckets {
		total += bucket.count
		low = math.Min(low, bucket.low)
		high = math.Max(high, bucket.high)
	}
	if total <= 0 || math.IsInf(low, 0) || math.IsInf(high, 0) {
		return nil
	}
	target := q * total
	for range 80 {
		mid := low + (high-low)/2
		if histogramCDF(buckets, mid) < target {
			low = mid
		} else {
			high = mid
		}
	}
	value := low + (high-low)/2
	return &value
}

func histogramCDF(buckets []distributionBucket, x float64) float64 {
	var result float64
	for _, bucket := range buckets {
		if x < bucket.low {
			continue
		}
		if x >= bucket.high || bucket.high <= bucket.low {
			result += bucket.count
			continue
		}
		fraction := (x - bucket.low) / (bucket.high - bucket.low)
		if bucket.logarithmic && bucket.low > 0 {
			fraction = math.Log(x/bucket.low) / math.Log(bucket.high/bucket.low)
		} else if bucket.logarithmic && bucket.high < 0 {
			fraction = math.Log(math.Abs(bucket.low)/math.Abs(x)) / math.Log(math.Abs(bucket.low)/math.Abs(bucket.high))
		}
		result += bucket.count * fraction
	}
	return result
}

func nullableFloat(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	value := v.Float64
	return &value
}

func nullableUint64Float(v sql.Null[uint64]) *float64 {
	if !v.Valid {
		return nil
	}
	value := float64(v.V)
	return &value
}

func subtractNullableUint64(current, previous sql.Null[uint64]) *float64 {
	if !current.Valid || !previous.Valid || current.V < previous.V {
		return nil
	}
	value := float64(current.V - previous.V)
	return &value
}

func subtractNullable(current, previous sql.NullFloat64) *float64 {
	if !current.Valid || !previous.Valid {
		return nil
	}
	value := current.Float64 - previous.Float64
	return &value
}

func minPointer(current, candidate *float64) *float64 {
	if candidate == nil {
		return current
	}
	if current == nil || *candidate < *current {
		value := *candidate
		return &value
	}
	return current
}

func maxPointer(current, candidate *float64) *float64 {
	if candidate == nil {
		return current
	}
	if current == nil || *candidate > *current {
		value := *candidate
		return &value
	}
	return current
}
