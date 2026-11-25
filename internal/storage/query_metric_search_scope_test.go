package storage

import (
	"context"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pmetric"
)

// withResourceAttr tags every resource in md, so two otherwise identical
// series can differ only by a resource attribute the search grammar targets.
func withResourceAttr(md pmetric.Metrics, key, value string) pmetric.Metrics {
	for i := range md.ResourceMetrics().Len() {
		md.ResourceMetrics().At(i).Resource().Attributes().PutStr(key, value)
	}
	return md
}

const envKey = "deployment.environment.name"

func TestMetricAggregate_SearchScopesContributingSeries(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(ctx, withResourceAttr(buildDeltaSumWithAttrs("reqs", "svc", 5, t0, map[string]string{"region": "A", "route": "/a"}), envKey, "prod"))
	s.AddMetrics(ctx, withResourceAttr(buildDeltaSumWithAttrs("reqs", "svc", 3, t0, map[string]string{"region": "A", "route": "/b"}), envKey, "staging"))
	s.Sync()

	for _, tt := range []struct {
		name   string
		search string
		want   []aggregateGroupWant
	}{
		{"omitted search sums every series", "", []aggregateGroupWant{{values: []string{"A"}, value: 8}}},
		{"resource condition excludes the other environment", "resource." + envKey + ":prod", []aggregateGroupWant{{values: []string{"A"}, value: 5}}},
		{"negated resource condition", "-resource." + envKey + ":prod", []aggregateGroupWant{{values: []string{"A"}, value: 3}}},
		{"point attribute condition", "attributes.route:/b", []aggregateGroupWant{{values: []string{"A"}, value: 3}}},
		{"conditions must all match one series", "resource." + envKey + ":prod attributes.route:/b", nil},
		{"free text keeps the metric-name substring meaning", "req", []aggregateGroupWant{{values: []string{"A"}, value: 8}}},
		{"free text not matching the metric name", "latency", nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			out, err := s.MetricAggregate(ctx, "svc", "reqs", []string{"region"}, time.Minute, t0, t0.Add(time.Minute), tt.search, false)
			if err != nil {
				t.Fatalf("MetricAggregate: %v", err)
			}
			assertAggregateGroups(t, out, tt.want)
		})
	}
}

func TestMetricAggregate_SearchScopesAutoBucketExtent(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, offset := range []time.Duration{0, 3 * time.Second, 300 * time.Second} {
		s.AddMetrics(ctx, withResourceAttr(buildDeltaSumWithAttrs("reqs", "svc", 1, t0.Add(offset), map[string]string{"region": "A"}), envKey, "prod"))
	}
	// Without the search this series widens the extent to a 100s bucket,
	// merging the first two prod points.
	s.AddMetrics(ctx, withResourceAttr(buildDeltaSumWithAttrs("reqs", "svc", 1, t0.Add(15000*time.Second), map[string]string{"region": "B"}), envKey, "staging"))
	s.Sync()

	out, err := s.MetricAggregate(ctx, "svc", "reqs", []string{"region"}, 0, t0.Add(-time.Hour), t0.Add(24*time.Hour), "resource."+envKey+":prod", false)
	if err != nil {
		t.Fatalf("MetricAggregate: %v", err)
	}
	if len(out) != 1 || len(out[0].Points) != 3 {
		t.Fatalf("got %+v, want one group with three 2s buckets", out)
	}
	for i, offset := range []time.Duration{0, 2 * time.Second, 300 * time.Second} {
		if got := out[0].Points[i].TS; !got.Equal(t0.Add(offset)) {
			t.Errorf("point %d ts = %v, want %v", i, got, t0.Add(offset))
		}
	}
}

func TestMetricDistributionStats_SearchScopesContributingSeries(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(ctx, withResourceAttr(explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{4, 0, 0}, 20, 5, 5, t0), envKey, "prod"))
	s.AddMetrics(ctx, withResourceAttr(explicitHistogram("latency", pmetric.AggregationTemporalityDelta, []uint64{0, 0, 2}, 60, 30, 30, t0), envKey, "staging"))
	s.Sync()

	for _, tt := range []struct {
		name      string
		search    string
		wantCount int64
		wantMax   float64
	}{
		{"omitted search merges every series", "", 6, 30},
		{"resource condition excludes the other environment", "resource." + envKey + ":prod", 4, 5},
		{"negated resource condition", "-resource." + envKey + ":prod", 2, 30},
		{"free text not matching the metric name", "requests", 0, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			series, err := s.MetricDistributionStats(ctx, "svc", "latency", []string{}, t0.Add(-time.Second), t0.Add(time.Second), tt.search)
			if err != nil {
				t.Fatal(err)
			}
			if tt.wantCount == 0 {
				if len(series) != 0 {
					t.Fatalf("series = %+v, want none", series)
				}
				return
			}
			if len(series) != 1 {
				t.Fatalf("series = %+v, want one group", series)
			}
			stats := series[0].Stats
			if stats.Count != tt.wantCount || stats.Max == nil || *stats.Max != tt.wantMax {
				t.Fatalf("stats = %+v, want count %d max %v", stats, tt.wantCount, tt.wantMax)
			}
		})
	}
}
