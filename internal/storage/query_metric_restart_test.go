package storage

import (
	"context"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

func TestMetricPoints_RestartedHistogramKeepsItsSumAfterPointWithoutSum(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	base := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	point := func(start, ts time.Time, count uint64, counts []uint64, sum *float64) pmetric.Metrics {
		md := pmetric.NewMetrics()
		histogram := histogramMetric(md, "latency").SetEmptyHistogram()
		histogram.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
		p := histogram.DataPoints().AppendEmpty()
		p.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		p.SetTimestamp(pcommon.NewTimestampFromTime(ts))
		p.SetCount(count)
		if sum != nil {
			p.SetSum(*sum)
		}
		p.ExplicitBounds().FromRaw([]float64{10, 20})
		p.BucketCounts().FromRaw(counts)
		return md
	}
	sum := 70.0
	s.AddMetrics(ctx, point(base, base.Add(time.Minute), 5, []uint64{5, 0, 0}, nil))
	s.AddMetrics(ctx, point(base.Add(90*time.Second), base.Add(2*time.Minute), 7, []uint64{7, 0, 0}, &sum))
	s.Sync()

	from, to := base, base.Add(time.Hour)
	points, err := s.MetricPoints(ctx, "svc", "latency", from, to)
	if err != nil {
		t.Fatal(err)
	}
	if len(points) != 2 || points[1].Count == nil || points[1].Sum == nil || points[1].Value == nil {
		t.Fatalf("points = %+v, want the restarted point with a count, sum and value", points)
	}
	if *points[1].Count != 7 || *points[1].Sum != 70 || *points[1].Value != 10 {
		t.Errorf("count delta = %v, sum delta = %v, value = %v, want 7, 70 and 10",
			*points[1].Count, *points[1].Sum, *points[1].Value)
	}
	stats, err := s.MetricDistributionStats(ctx, "svc", "latency", []string{}, from, to, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(stats) != 1 || stats[0].Stats.Mean == nil || *stats[0].Stats.Mean != 10 {
		t.Errorf("distribution stats = %+v, want a mean of 10", stats)
	}
}

// The metrics list derives its latest value in a query of its own, which has
// to read a restart the way the points do.
func TestMetricsPage_LatestValueTakesRestartedCounterWhole(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	base := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	counter := func(start, ts time.Time, value int64) pmetric.Metrics {
		md := pmetric.NewMetrics()
		sum := histogramMetric(md, "requests").SetEmptySum()
		sum.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
		sum.SetIsMonotonic(true)
		p := sum.DataPoints().AppendEmpty()
		p.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		p.SetTimestamp(pcommon.NewTimestampFromTime(ts))
		p.SetIntValue(value)
		return md
	}
	// The process restarted and had already counted past its previous total
	// by the next export.
	s.AddMetrics(ctx, counter(base, base.Add(time.Minute), 100))
	s.AddMetrics(ctx, counter(base.Add(90*time.Second), base.Add(2*time.Minute), 150))
	s.Sync()

	points, err := s.MetricPoints(ctx, "svc", "requests", base, base.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(points) != 2 || points[1].Value == nil || *points[1].Value != 150 {
		t.Fatalf("points = %+v, want the restarted point taken whole at 150", points)
	}
	latest, err := s.LatestValue(ctx, "svc", "requests")
	if err != nil {
		t.Fatal(err)
	}
	if latest == nil || *latest != 150 {
		t.Errorf("LatestValue = %v, want 150", formatOptionalFloat(latest))
	}
	items, _, err := s.MetricsPageSearch(ctx, base, time.Now().Add(time.Hour), nil, 10, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].LatestValue == nil || *items[0].LatestValue != 150 {
		t.Errorf("metrics page = %+v, want one metric with a latest value of 150", items)
	}
}
