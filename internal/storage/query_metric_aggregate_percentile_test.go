package storage

import (
	"context"
	"math"
	"slices"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

func exponentialHistogram(name string, temporality pmetric.AggregationTemporality, positive []uint64, sum, min, max float64, ts time.Time, attrs map[string]string) pmetric.Metrics {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName(name)
	histogram := metric.SetEmptyExponentialHistogram()
	histogram.SetAggregationTemporality(temporality)
	point := histogram.DataPoints().AppendEmpty()
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	point.SetCount(sumUint64(positive))
	point.SetSum(sum)
	point.SetMin(min)
	point.SetMax(max)
	point.SetScale(0)
	point.Positive().SetOffset(0)
	point.Positive().BucketCounts().FromRaw(positive)
	for key, value := range attrs {
		point.Attributes().PutStr(key, value)
	}
	return md
}

type percentileWant struct {
	offset time.Duration
	// p50 nil means every percentile must be null for the bucket.
	p50 *float64
}

// assertAggregatePercentiles checks each bucket's percentiles against both a
// hand-computed p50 and MetricDistributionStats over exactly that bucket,
// which shares the delta derivation and quantile estimate.
func assertAggregatePercentiles(t *testing.T, s *Storage, metric string, t0 time.Time, out []AggregateSeries, want []percentileWant) {
	t.Helper()
	ctx := context.Background()
	if len(out) != 1 || len(out[0].Points) != len(want) {
		t.Fatalf("shape = %+v, want one group with %d buckets", out, len(want))
	}
	for i, expected := range want {
		point := out[0].Points[i]
		if !point.TS.Equal(t0.Add(expected.offset)) {
			t.Fatalf("point %d ts = %v, want %v", i, point.TS, t0.Add(expected.offset))
		}
		if expected.p50 == nil {
			if point.P50 != nil || point.P95 != nil || point.P99 != nil {
				t.Errorf("point %d percentiles = %v/%v/%v, want null", i, point.P50, point.P95, point.P99)
			}
			continue
		}
		if point.P50 == nil || math.Abs(*point.P50-*expected.p50) > 1e-9 {
			t.Errorf("point %d p50 = %v, want %v", i, point.P50, *expected.p50)
		}
		stats, err := s.MetricDistributionStats(ctx, "svc", metric, []string{"region"}, point.TS, point.TS.Add(time.Minute), "")
		if err != nil {
			t.Fatal(err)
		}
		if len(stats) != 1 || !slices.Equal(stats[0].GroupValues, out[0].GroupValues) {
			t.Fatalf("window stats for point %d = %+v", i, stats)
		}
		for _, pair := range []struct {
			name      string
			got, want *float64
		}{{"p50", point.P50, stats[0].Stats.P50}, {"p95", point.P95, stats[0].Stats.P95}, {"p99", point.P99, stats[0].Stats.P99}} {
			if pair.got == nil || pair.want == nil || math.Abs(*pair.got-*pair.want) > 1e-9 {
				t.Errorf("point %d %s = %v, want window stats %v", i, pair.name, pair.got, pair.want)
			}
		}
	}
}

func TestMetricAggregate_DistributionPercentiles(t *testing.T) {
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	regionA := func(worker string) map[string]string { return map[string]string{"region": "A", "worker": worker} }
	delta, cumulative := pmetric.AggregationTemporalityDelta, pmetric.AggregationTemporalityCumulative

	tests := []struct {
		name   string
		metric string
		from   time.Time
		points []pmetric.Metrics
		want   []percentileWant
	}{
		{
			name:   "delta histogram merges series per bucket and nulls an empty bucket",
			metric: "latency",
			from:   t0,
			points: []pmetric.Metrics{
				explicitHistogram("latency", delta, []uint64{1, 2, 1}, 55, 5, 25, t0, regionA("1")),
				explicitHistogram("latency", delta, []uint64{0, 0, 2}, 60, 30, 30, t0.Add(10*time.Second), regionA("2")),
				explicitHistogram("latency", delta, []uint64{0, 0, 0}, 0, 0, 0, t0.Add(time.Minute), regionA("1")),
				explicitHistogram("latency", delta, []uint64{0, 4, 0}, 60, 12, 18, t0.Add(2*time.Minute), regionA("1")),
			},
			want: []percentileWant{{0, float64Ptr(20)}, {time.Minute, nil}, {2 * time.Minute, float64Ptr(15)}},
		},
		{
			name:   "cumulative histogram differences buckets across a counter reset",
			metric: "latency",
			from:   t0,
			points: []pmetric.Metrics{
				explicitHistogram("latency", cumulative, []uint64{1, 1, 0}, 15, 5, 15, t0.Add(-30*time.Second), regionA("1")),
				explicitHistogram("latency", cumulative, []uint64{1, 3, 1}, 55, 5, 30, t0, regionA("1")),
				// The count drops, so the raw buckets are this interval's observations.
				explicitHistogram("latency", cumulative, []uint64{0, 1, 0}, 15, 15, 15, t0.Add(time.Minute), regionA("1")),
				explicitHistogram("latency", cumulative, []uint64{0, 1, 0}, 15, 15, 15, t0.Add(2*time.Minute), regionA("1")),
			},
			want: []percentileWant{{0, float64Ptr(17.5)}, {time.Minute, float64Ptr(15)}, {2 * time.Minute, nil}},
		},
		{
			name:   "delta exponential histogram",
			metric: "latency.exp",
			from:   t0,
			points: []pmetric.Metrics{
				exponentialHistogram("latency.exp", delta, []uint64{1, 1}, 3, 1, 2, t0, regionA("1")),
				exponentialHistogram("latency.exp", delta, []uint64{0, 0}, 0, 0, 0, t0.Add(time.Minute), regionA("1")),
			},
			want: []percentileWant{{0, float64Ptr(2)}, {time.Minute, nil}},
		},
		{
			name:   "cumulative exponential histogram",
			metric: "latency.exp",
			from:   t0,
			points: []pmetric.Metrics{
				exponentialHistogram("latency.exp", cumulative, []uint64{1, 1}, 3, 1, 2, t0.Add(-30*time.Second), regionA("1")),
				exponentialHistogram("latency.exp", cumulative, []uint64{1, 3}, 11, 1, 4, t0, regionA("1")),
			},
			want: []percentileWant{{0, float64Ptr(math.Sqrt(8))}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := openTestStorage(t, Options{})
			ctx := context.Background()
			for _, md := range tt.points {
				s.AddMetrics(ctx, md)
			}
			s.Sync()

			out, err := s.MetricAggregate(ctx, "svc", tt.metric, []string{"region"}, time.Minute, tt.from, tt.from.Add(time.Hour), "", true)
			if err != nil {
				t.Fatalf("MetricAggregate: %v", err)
			}
			assertAggregatePercentiles(t, s, tt.metric, t0, out, tt.want)
		})
	}
}

func TestMetricAggregate_PercentilesRespectSearch(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	region := map[string]string{"region": "A"}
	s.AddMetrics(ctx, withResourceAttr(explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 4, 0}, 60, 12, 18, t0, region), envKey, "prod"))
	s.AddMetrics(ctx, withResourceAttr(explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 0, 40}, 1200, 30, 30, t0, region), envKey, "staging"))
	s.Sync()

	out, err := s.MetricAggregate(ctx, "svc", "latency", []string{"region"}, time.Minute, t0, t0.Add(time.Minute), "resource."+envKey+":prod", true)
	if err != nil {
		t.Fatalf("MetricAggregate: %v", err)
	}
	if len(out) != 1 || len(out[0].Points) != 1 {
		t.Fatalf("shape = %+v", out)
	}
	if p := out[0].Points[0].P99; p == nil || *p > 20 {
		t.Fatalf("p99 = %v, want within the prod-only (10, 20] bucket", p)
	}
}

func TestMetricAggregate_PercentilesNullForNonHistogramTypes(t *testing.T) {
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	// Summaries are cumulative, so a predecessor gives the bucket a count.
	summary := pmetric.NewMetrics()
	rm := summary.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName("summary")
	points := metric.SetEmptySummary().DataPoints()
	for i, offset := range []time.Duration{-time.Second, 0} {
		dp := points.AppendEmpty()
		dp.SetTimestamp(pcommon.NewTimestampFromTime(t0.Add(offset)))
		dp.SetCount(uint64(3 + i))
		dp.SetSum(float64(21 + i*7))
		dp.Attributes().PutStr("region", "A")
		quantile := dp.QuantileValues().AppendEmpty()
		quantile.SetQuantile(0.5)
		quantile.SetValue(7)
	}

	for _, tt := range []struct {
		metric string
		md     pmetric.Metrics
	}{
		{"gauge", buildGaugeWithAttrs("gauge", "svc", 1, t0, map[string]string{"region": "A"})},
		{"sum", buildDeltaSumWithAttrs("sum", "svc", 1, t0, map[string]string{"region": "A"})},
		{"summary", summary},
	} {
		t.Run(tt.metric, func(t *testing.T) {
			s := openTestStorage(t, Options{})
			ctx := context.Background()
			s.AddMetrics(ctx, tt.md)
			s.Sync()
			out, err := s.MetricAggregate(ctx, "svc", tt.metric, []string{"region"}, time.Minute, t0, t0.Add(time.Minute), "", true)
			if err != nil {
				t.Fatalf("MetricAggregate: %v", err)
			}
			if len(out) != 1 || len(out[0].Points) != 1 {
				t.Fatalf("shape = %+v", out)
			}
			if p := out[0].Points[0]; p.P50 != nil || p.P95 != nil || p.P99 != nil {
				t.Errorf("percentiles = %v/%v/%v, want null", p.P50, p.P95, p.P99)
			}
		})
	}
}

func TestMetricAggregate_PercentilesWithMultipleGroupKeys(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(ctx, explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 4, 0}, 60, 12, 18, t0, map[string]string{"region": "A", "route": "/a"}))
	s.Sync()

	out, err := s.MetricAggregate(ctx, "svc", "latency", []string{"region", "route"}, time.Minute, t0, t0.Add(time.Minute), "", true)
	if err != nil {
		t.Fatalf("MetricAggregate: %v", err)
	}
	if len(out) != 1 || len(out[0].Points) != 1 {
		t.Fatalf("shape = %+v", out)
	}
	if p := out[0].Points[0].P50; p == nil || math.Abs(*p-15) > 1e-9 {
		t.Fatalf("p50 = %v, want 15", p)
	}
}

// Percentiles cost a second pass over the histogram points, so callers that
// do not read them opt out.
func TestMetricAggregate_PercentilesOnlyWhenRequested(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(ctx, explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 4, 0}, 60, 12, 18, t0, map[string]string{"region": "A"}))
	s.Sync()

	out, err := s.MetricAggregate(ctx, "svc", "latency", []string{"region"}, time.Minute, t0, t0.Add(time.Minute), "", false)
	if err != nil {
		t.Fatalf("MetricAggregate: %v", err)
	}
	if len(out) != 1 || len(out[0].Points) != 1 {
		t.Fatalf("shape = %+v", out)
	}
	if p := out[0].Points[0]; p.Count == nil || *p.Count != 4 || p.P50 != nil || p.P95 != nil || p.P99 != nil {
		t.Fatalf("point = %+v, want count 4 without percentiles", p)
	}
}

// GraphQL windows can be arbitrarily wide; the histogram passes must clamp
// them the way the aggregate CTE does instead of failing or matching nothing.
func TestMetricAggregate_PercentilesOverUnboundedWindow(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(ctx, explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 4, 0}, 60, 12, 18, t0, map[string]string{"region": "A"}))
	s.Sync()
	from, to := time.Time{}, time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC)

	for _, search := range []string{"", "attributes.region:A"} {
		out, err := s.MetricAggregate(ctx, "svc", "latency", []string{"region"}, 0, from, to, search, true)
		if err != nil {
			t.Fatalf("MetricAggregate(%q): %v", search, err)
		}
		if len(out) != 1 || len(out[0].Points) != 1 || out[0].Points[0].P50 == nil {
			t.Fatalf("MetricAggregate(%q) = %+v, want one bucket with p50", search, out)
		}
		stats, err := s.MetricDistributionStats(ctx, "svc", "latency", []string{"region"}, from, to, search)
		if err != nil {
			t.Fatalf("MetricDistributionStats(%q): %v", search, err)
		}
		if len(stats) != 1 || stats[0].Stats.Count != 4 {
			t.Fatalf("MetricDistributionStats(%q) = %+v, want count 4", search, stats)
		}
	}
}
