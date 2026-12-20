package storage

import (
	"context"
	"database/sql"
	"math"
	"slices"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

func explicitHistogram(name string, temporality pmetric.AggregationTemporality, counts []uint64, sum, min, max float64, ts time.Time, attrs ...map[string]string) pmetric.Metrics {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName(name)
	histogram := metric.SetEmptyHistogram()
	histogram.SetAggregationTemporality(temporality)
	point := histogram.DataPoints().AppendEmpty()
	point.SetCount(sumUint64(counts))
	point.SetSum(sum)
	point.SetMin(min)
	point.SetMax(max)
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	if len(attrs) > 0 {
		for key, value := range attrs[0] {
			point.Attributes().PutStr(key, value)
		}
	}
	point.ExplicitBounds().FromRaw([]float64{10, 20})
	point.BucketCounts().FromRaw(counts)
	return md
}

func sumUint64(values []uint64) uint64 {
	var total uint64
	for _, value := range values {
		total += value
	}
	return total
}

func TestMetricDistributionStats_DeltaHistogram(t *testing.T) {
	s := openTestStorage(t, Options{})
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{1, 2, 1}, 55, 5, 25, t0))
	s.Sync()

	series, err := s.MetricDistributionStats(context.Background(), "svc", "latency", nil, t0.Add(-time.Second), t0.Add(time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 1 {
		t.Fatal("expected statistics")
	}
	stats := &series[0].Stats
	if stats.Count != 4 || stats.Mean == nil || *stats.Mean != 13.75 {
		t.Fatalf("unexpected count/mean: %+v", stats)
	}
	if stats.Min == nil || *stats.Min != 5 || stats.Max == nil || *stats.Max != 25 {
		t.Fatalf("unexpected min/max: %+v", stats)
	}
	if stats.P50 == nil || math.Abs(*stats.P50-15) > 1e-9 {
		t.Fatalf("p50 = %v, want 15", stats.P50)
	}
}

func TestMetricDistributionStats_CumulativeUsesPredecessorAndBucketDeltas(t *testing.T) {
	s := openTestStorage(t, Options{})
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{1, 1, 0}, 15, 5, 15, t0))
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{1, 3, 1}, 55, 5, 30, t0.Add(time.Second)))
	s.Sync()

	series, err := s.MetricDistributionStats(context.Background(), "svc", "latency", nil, t0.Add(500*time.Millisecond), t0.Add(2*time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 1 {
		t.Fatalf("unexpected series: %+v", series)
	}
	stats := &series[0].Stats
	if stats.Count != 3 || stats.Mean == nil || math.Abs(*stats.Mean-40.0/3.0) > 1e-9 {
		t.Fatalf("unexpected stats: %+v", stats)
	}
	if stats.P50 == nil || math.Abs(*stats.P50-17.5) > 1e-9 {
		t.Fatalf("p50 = %v, want 17.5", stats.P50)
	}
	if stats.Min == nil || *stats.Min != 5 || stats.Max == nil || *stats.Max != 30 {
		t.Fatalf("cumulative min/max must reduce the points in the window: %+v", stats)
	}
}

func TestMetricDistributionStats_ExponentialHistogram(t *testing.T) {
	s := openTestStorage(t, Options{})
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName("latency.exp")
	histogram := metric.SetEmptyExponentialHistogram()
	histogram.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
	point := histogram.DataPoints().AppendEmpty()
	point.SetTimestamp(pcommon.NewTimestampFromTime(t0))
	point.SetCount(2)
	point.SetSum(3)
	point.SetMin(1)
	point.SetMax(2)
	point.SetScale(0)
	point.Positive().SetOffset(0)
	point.Positive().BucketCounts().FromRaw([]uint64{1, 1})
	s.AddMetrics(context.Background(), md)
	s.Sync()

	series, err := s.MetricDistributionStats(context.Background(), "svc", "latency.exp", nil, t0.Add(-time.Second), t0.Add(time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 1 || series[0].Stats.P50 == nil || math.Abs(*series[0].Stats.P50-2) > 1e-9 {
		t.Fatalf("unexpected exponential histogram stats: %+v", series)
	}
}

func TestMetricDistributionStats_GroupsAndMergesAttributeSeries(t *testing.T) {
	s := openTestStorage(t, Options{})
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	add := func(counts []uint64, sum float64, attrs map[string]string) {
		s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityDelta,
			counts, sum, 1, 30, t0, attrs))
	}
	add([]uint64{1, 0, 0}, 5, map[string]string{"model": "opus", "worker": "a"})
	add([]uint64{0, 1, 0}, 15, map[string]string{"model": "opus", "worker": "b"})
	add([]uint64{0, 0, 2}, 50, map[string]string{"model": "haiku", "worker": "c"})
	add([]uint64{1, 0, 0}, 4, map[string]string{"worker": "d"})
	s.Sync()

	series, err := s.MetricDistributionStats(context.Background(), "svc", "latency", []string{"model"}, t0.Add(-time.Second), t0.Add(time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 3 {
		t.Fatalf("groups = %+v, want (unset), haiku, opus", series)
	}
	want := map[string]struct {
		count int64
		mean  float64
	}{
		"":      {count: 1, mean: 4},
		"haiku": {count: 2, mean: 25},
		"opus":  {count: 2, mean: 10},
	}
	for _, item := range series {
		key := item.GroupValues[0]
		expected, ok := want[key]
		if !ok || item.Stats.Count != expected.count || item.Stats.Mean == nil || *item.Stats.Mean != expected.mean {
			t.Errorf("group %q = %+v, want %+v", key, item.Stats, expected)
		}
	}

	series, err = s.MetricDistributionStats(context.Background(), "svc", "latency", nil, t0.Add(-time.Second), t0.Add(time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 4 {
		t.Fatalf("full attribute groups = %d, want 4: %+v", len(series), series)
	}
	for _, item := range series {
		if item.Attributes == nil {
			t.Fatalf("full attribute group has no attributes: %+v", item)
		}
	}
}

func TestMetricDistributionStats_DeltaDerivesBeforeGrouping(t *testing.T) {
	s := openTestStorage(t, Options{})
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	attrsA := map[string]string{"model": "opus", "worker": "a"}
	attrsB := map[string]string{"model": "opus", "worker": "b"}
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{1, 0, 0}, 5, 5, 5, t0, attrsA))
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{0, 1, 0}, 15, 15, 15, t0, attrsB))
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{2, 1, 0}, 25, 5, 15, t0.Add(time.Second), attrsA))
	s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{0, 2, 1}, 40, 15, 25, t0.Add(time.Second), attrsB))
	s.Sync()

	series, err := s.MetricDistributionStats(context.Background(), "svc", "latency", []string{"model"}, t0.Add(500*time.Millisecond), t0.Add(2*time.Second), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 1 || series[0].Stats.Count != 4 || series[0].Stats.Mean == nil || *series[0].Stats.Mean != 11.25 {
		t.Fatalf("unexpected grouped cumulative stats: %+v", series)
	}
}

func TestMetricDistributionStats_CumulativePredecessorAtAnyDistance(t *testing.T) {
	for name, gap := range map[string]time.Duration{
		"inside recent range":  time.Second,
		"outside recent range": 2 * metricPredecessorLookback,
	} {
		t.Run(name, func(t *testing.T) {
			s := openTestStorage(t, Options{})
			t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
			current := t0.Add(gap)
			s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{1, 1, 0}, 15, 5, 15, t0))
			s.AddMetrics(context.Background(), explicitHistogram("latency", pmetric.AggregationTemporalityCumulative, []uint64{1, 3, 1}, 55, 5, 30, current))
			s.Sync()

			series, err := s.MetricDistributionStats(context.Background(), "svc", "latency", nil, current.Add(-time.Millisecond), current.Add(time.Second), "")
			if err != nil {
				t.Fatal(err)
			}
			if len(series) != 1 || series[0].Stats.Count != 3 {
				t.Fatalf("series = %+v, want one group whose count is the delta (3) against the predecessor", series)
			}
		})
	}
}

func TestDifferenceBuckets_MergesBucketsUnderTheLargerZeroThreshold(t *testing.T) {
	exponential := func(scale int64, threshold float64, negativeOffset, positiveOffset int64, negative []uint64, zero uint64, positive []uint64) *histogramPoint {
		return &histogramPoint{
			kind:           "exponential",
			layoutHash:     sql.Null[uint64]{V: uint64(scale) ^ math.Float64bits(threshold), Valid: true},
			scale:          sql.NullInt64{Int64: scale, Valid: true},
			zeroThreshold:  sql.NullFloat64{Float64: threshold, Valid: true},
			zeroCount:      sql.Null[uint64]{V: zero, Valid: true},
			negativeOffset: sql.NullInt64{Int64: negativeOffset, Valid: true},
			negativeCounts: negative,
			positiveOffset: sql.NullInt64{Int64: positiveOffset, Valid: true},
			positiveCounts: positive,
		}
	}
	for _, tc := range []struct {
		name            string
		point, previous *histogramPoint
		threshold       float64
		counts          []uint64
	}{
		{
			// Scale 0: the negative buckets end at magnitudes 0.5, 1 and 2, the
			// positive ones at 1 and 2. Everything up to 1 is in point's zero count.
			name:      "both sides",
			previous:  exponential(0, 0, -2, -1, []uint64{1, 2, 3}, 1, []uint64{4, 5}),
			point:     exponential(0, 1, 0, 0, []uint64{5}, 9, []uint64{5}),
			threshold: 1,
			counts:    []uint64{2, 1, 0},
		},
		{
			// Scale 1: 1.2 lies inside the bucket (1, sqrt 2], which holds
			// observations, so the comparison is made up to sqrt 2.
			name:      "inside an occupied bucket",
			previous:  exponential(1, 0, 0, 0, nil, 0, []uint64{3, 1}),
			point:     exponential(1, 1.2, 0, 0, nil, 1, []uint64{4, 1}),
			threshold: math.Sqrt2,
			counts:    []uint64{2, 0, 0},
		},
		{
			// Only the point that already has the threshold holds observations
			// in (1, sqrt 2]. They are above 1.2 by its own account, so 1.2 stands.
			name:      "inside a bucket only the wider point occupies",
			previous:  exponential(1, 0, 0, 1, nil, 2, []uint64{3}),
			point:     exponential(1, 1.2, 0, 0, nil, 2, []uint64{1, 3}),
			threshold: 1.2,
			counts:    []uint64{0, 1, 0},
		},
		{
			// Nothing was recorded in (1, sqrt 2], so 1.2 stands.
			name:      "inside an empty bucket",
			previous:  exponential(1, 0, 0, -1, nil, 0, []uint64{3, 0, 1}),
			point:     exponential(1, 1.2, 0, 1, nil, 4, []uint64{2}),
			threshold: 1.2,
			counts:    []uint64{1, 1},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			layout, counts, _ := differenceBuckets(tc.point, tc.previous)
			if layout == nil {
				t.Fatal("buckets were not differenced")
			}
			if layout.zeroThreshold.Float64 != tc.threshold {
				t.Errorf("zero threshold = %v, want %v", layout.zeroThreshold.Float64, tc.threshold)
			}
			if !slices.Equal(counts, tc.counts) {
				t.Errorf("counts = %v, want %v", counts, tc.counts)
			}
		})
	}

	if layout, _, reset := differenceBuckets(exponential(0, 1, 0, 0, nil, 1, nil), exponential(0, -1, 0, 0, nil, 1, nil)); layout != nil || reset {
		t.Errorf("a negative zero threshold: differenced = %v, reset = %v, want neither", layout != nil, reset)
	}
	// A zero count cannot be split, so a stream that goes on does not lower
	// its threshold.
	if layout, _, reset := differenceBuckets(exponential(0, 0, 0, -1, nil, 9, []uint64{1, 4}), exponential(0, 1, 0, 0, nil, 9, []uint64{4})); layout != nil || !reset {
		t.Errorf("a lowered zero threshold: differenced = %v, reset = %v, want a reset", layout != nil, reset)
	}
}

func TestDifferenceBuckets_AlignsBothSidesAtTheLowerScale(t *testing.T) {
	exponential := func(scale, negativeOffset, positiveOffset int64, negative []uint64, zero uint64, positive []uint64) *histogramPoint {
		return &histogramPoint{
			kind:           "exponential",
			layoutHash:     sql.Null[uint64]{V: uint64(scale), Valid: true},
			scale:          sql.NullInt64{Int64: scale, Valid: true},
			zeroThreshold:  sql.NullFloat64{Valid: true},
			zeroCount:      sql.Null[uint64]{V: zero, Valid: true},
			negativeOffset: sql.NullInt64{Int64: negativeOffset, Valid: true},
			negativeCounts: negative,
			positiveOffset: sql.NullInt64{Int64: positiveOffset, Valid: true},
			positiveCounts: positive,
		}
	}
	// Negative buckets at indexes 4..7 and positive ones at -3..-2.
	previous := exponential(3, 4, -3, []uint64{1, 2, 0, 4}, 5, []uint64{6, 7})
	// One scale down they are indexes 2..3 and -2..-1; point's arrays start earlier.
	point := exponential(2, 1, -2, []uint64{1, 3, 6}, 8, []uint64{6, 9, 2})

	layout, counts, _ := differenceBuckets(point, previous)
	if layout == nil {
		t.Fatal("buckets were not differenced")
	}
	if layout.scale.Int64 != 2 || layout.negativeOffset.Int64 != 1 || layout.positiveOffset.Int64 != -2 {
		t.Errorf("layout = scale %d, negative offset %d, positive offset %d, want 2, 1, -2",
			layout.scale.Int64, layout.negativeOffset.Int64, layout.positiveOffset.Int64)
	}
	if want := []uint64{1, 0, 2, 3, 0, 2, 2}; !slices.Equal(counts, want) {
		t.Errorf("counts = %v, want %v", counts, want)
	}

	for _, tc := range []struct {
		name            string
		point, previous *histogramPoint
	}{
		// Buckets cannot be split, so a stream that goes on does not raise its scale.
		{"scale raised", exponential(3, 2, -4, []uint64{1, 0, 1, 2, 2, 4}, 8, []uint64{3, 3, 4, 5, 1, 1}),
			exponential(2, 1, -2, []uint64{0, 3, 4}, 5, []uint64{6, 7, 0})},
		{"an occupied previous bucket outside the point's range", exponential(2, 3, -2, []uint64{9}, 9, []uint64{9, 9}), previous},
		{"a bucket with fewer observations", exponential(2, 1, -2, []uint64{1, 2, 6}, 8, []uint64{6, 9, 2}), previous},
		{"a lower zero count", exponential(2, 1, -2, []uint64{1, 3, 6}, 4, []uint64{6, 9, 2}), previous},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if layout, _, reset := differenceBuckets(tc.point, tc.previous); layout != nil || !reset {
				t.Errorf("differenced = %v, reset = %v, want a reset", layout != nil, reset)
			}
		})
	}
}

func TestMetricPoints_HistogramSumMayDecreaseWithoutRestart(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	base := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	// Two more observations summing to -15: the count grows and the sum falls.
	s.AddMetrics(ctx, explicitHistogram("m", pmetric.AggregationTemporalityCumulative, []uint64{2, 0, 0}, 10, 0, 0, base))
	s.AddMetrics(ctx, explicitHistogram("m", pmetric.AggregationTemporalityCumulative, []uint64{4, 0, 0}, -5, 0, 0, base.Add(time.Minute)))
	s.Sync()

	points, err := s.MetricPoints(ctx, "svc", "m", base, base.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(points) != 2 || points[1].Count == nil || points[1].Sum == nil {
		t.Fatalf("got %+v, want a second point with count and sum", points)
	}
	if *points[1].Count != 2 || *points[1].Sum != -15 {
		t.Errorf("count delta = %v, sum delta = %v, want 2 and -15", *points[1].Count, *points[1].Sum)
	}
}
