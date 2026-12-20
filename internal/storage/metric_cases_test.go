package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

// These tests feed the cases in testdata/metric_cases to the implementation
// and compare against the outputs recorded with them. Each case is a short
// stream of points: delta.json for the delta derivation of a cumulative Sum,
// histogram.json for what each point of an exponential histogram adds to a
// window.

// caseRat is an exact rational written as "num/den".
type caseRat float64

func (r *caseRat) UnmarshalJSON(data []byte) error {
	var text string
	if err := json.Unmarshal(data, &text); err != nil {
		return err
	}
	value, ok := new(big.Rat).SetString(text)
	if !ok {
		return fmt.Errorf("invalid rational %q", text)
	}
	f, _ := value.Float64()
	*r = caseRat(f)
	return nil
}

func (r *caseRat) float() *float64 {
	if r == nil {
		return nil
	}
	value := float64(*r)
	return &value
}

func readMetricCases[T any](t *testing.T, name string) []T {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "metric_cases", name))
	if err != nil {
		t.Fatal(err)
	}
	var cases []T
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	if len(cases) == 0 {
		t.Fatalf("%s holds no cases", name)
	}
	return cases
}

func assertCaseFloat(t *testing.T, name string, got, want *float64) {
	t.Helper()
	if got == nil || want == nil {
		if got != want {
			t.Errorf("%s = %v, want %v", name, formatOptionalFloat(got), formatOptionalFloat(want))
		}
		return
	}
	if math.Abs(*got-*want) > 1e-9*math.Max(1, math.Abs(*want)) {
		t.Errorf("%s = %v, want %v", name, *got, *want)
	}
}

func formatOptionalFloat(v *float64) string {
	if v == nil {
		return "null"
	}
	return strconv.FormatFloat(*v, 'g', -1, 64)
}

var metricCaseEpoch = time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)

func TestMetricCases_DeltaDerivation(t *testing.T) {
	type row struct {
		Value      *caseRat `json:"value"`
		Cumulative caseRat  `json:"cumulative"`
	}
	type deltaCase struct {
		Name        string    `json:"name"`
		Temporality string    `json:"temporality"`
		Values      []caseRat `json:"values"`
		Starts      []int64   `json:"starts"`
		WindowStart int       `json:"windowStart"`
		Window      []row     `json:"window"`
	}
	for _, tc := range readMetricCases[deltaCase](t, "delta.json") {
		t.Run(tc.Name, func(t *testing.T) {
			s := openTestStorage(t, Options{})
			ctx := context.Background()
			exportAt := func(i int) time.Time { return metricCaseEpoch.Add(time.Duration(i) * 10 * time.Second) }
			for i, value := range tc.Values {
				build := buildCumulativeSum
				if tc.Temporality == "delta" {
					build = buildDeltaSum
				}
				md := build("requests", "svc", float64(value), exportAt(i))
				if tc.Starts != nil {
					// A zero start timestamp is OTLP's "unset", so offset it.
					start := metricCaseEpoch.Add(time.Duration(tc.Starts[i]+1) * time.Second)
					md.ResourceMetrics().At(0).ScopeMetrics().At(0).Metrics().At(0).Sum().DataPoints().At(0).
						SetStartTimestamp(pcommon.NewTimestampFromTime(start))
				}
				s.AddMetrics(ctx, md)
			}
			s.Sync()

			from := exportAt(tc.WindowStart)
			points, err := s.MetricPointsWithPredecessors(ctx, "svc", "requests", from, exportAt(len(tc.Values)))
			if err != nil {
				t.Fatal(err)
			}
			var window []DerivedPoint
			for _, point := range points {
				if !point.TS.Before(from) {
					window = append(window, point)
				}
			}
			if len(window) != len(tc.Window) {
				t.Fatalf("got %d window points, want %d", len(window), len(tc.Window))
			}
			for i, want := range tc.Window {
				assertCaseFloat(t, fmt.Sprintf("point %d value", i), window[i].Value, want.Value.float())
				assertCaseFloat(t, fmt.Sprintf("point %d cumulative", i), window[i].Cumulative, want.Cumulative.float())
			}
		})
	}
}

type caseHistogramPoint struct {
	Series        int      `json:"series"`
	Temporality   string   `json:"temporality"`
	StartTS       *int64   `json:"startTs"`
	Count         *uint64  `json:"count"`
	Sum           *caseRat `json:"sum"`
	Scale         *int64   `json:"scale"`
	ZeroThreshold *caseRat `json:"zeroThreshold"`
	Counts        []uint64 `json:"counts"`
	// Index of the first positive bucket.
	PositiveOffset int32 `json:"positiveOffset"`
}

type histogramCase struct {
	Name           string               `json:"name"`
	Points         []caseHistogramPoint `json:"points"`
	SQLCountDeltas []*caseRat           `json:"sqlCountDeltas"`
	SQLSumDeltas   []*caseRat           `json:"sqlSumDeltas"`
	TotalCount     caseRat              `json:"totalCount"`
	BucketMass     float64              `json:"bucketMass"`
	Buckets        []contributedBucket  `json:"buckets"`
	Mean           *caseRat             `json:"mean"`
}

// contributedBucket is one occupied bucket a point adds to the window:
// the zero bucket up to ZeroThreshold, or the positive bucket at Index of
// scale Scale.
type contributedBucket struct {
	Zero          bool    `json:"zero"`
	Scale         int64   `json:"scale"`
	Index         int64   `json:"index"`
	ZeroThreshold caseRat `json:"zeroThreshold"`
	Count         float64 `json:"count"`
}

// The cases' counts are pointCounts' layout for an exponential histogram
// without negative buckets: the zero count, then the positive buckets.
func (p caseHistogramPoint) stored() *histogramPoint {
	point := &histogramPoint{
		seriesKey:      uint64(p.Series),
		temporality:    p.Temporality,
		kind:           "exponential",
		zeroCount:      sql.Null[uint64]{V: p.Counts[0], Valid: true},
		positiveOffset: sql.NullInt64{Int64: int64(p.PositiveOffset), Valid: true},
		positiveCounts: p.Counts[1:],
	}
	if p.StartTS != nil {
		point.startTS = sql.NullTime{Time: metricCaseEpoch.Add(time.Duration(*p.StartTS) * time.Second), Valid: true}
	}
	if p.Count != nil {
		point.count = sql.Null[uint64]{V: *p.Count, Valid: true}
	}
	if p.Sum != nil {
		point.sum = sql.NullFloat64{Float64: float64(*p.Sum), Valid: true}
	}
	if p.Scale != nil {
		point.layoutHash = sql.Null[uint64]{V: uint64(*p.Scale)<<32 ^ math.Float64bits(float64(*p.ZeroThreshold)), Valid: true}
		point.scale = sql.NullInt64{Int64: *p.Scale, Valid: true}
		point.zeroThreshold = sql.NullFloat64{Float64: float64(*p.ZeroThreshold), Valid: true}
	}
	return point
}

func (p caseHistogramPoint) metrics(ts time.Time) pmetric.Metrics {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName("latency")
	histogram := metric.SetEmptyExponentialHistogram()
	histogram.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	if p.Temporality == "delta" {
		histogram.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
	}
	point := histogram.DataPoints().AppendEmpty()
	point.Attributes().PutStr("series", strconv.Itoa(p.Series))
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	if p.StartTS != nil {
		// A zero start timestamp is OTLP's "unset", so offset it.
		point.SetStartTimestamp(pcommon.NewTimestampFromTime(metricCaseEpoch.Add(time.Duration(*p.StartTS+1) * time.Second)))
	}
	point.SetCount(*p.Count)
	point.SetSum(float64(*p.Sum))
	point.SetScale(int32(*p.Scale))
	point.SetZeroThreshold(float64(*p.ZeroThreshold))
	point.SetZeroCount(p.Counts[0])
	point.Positive().SetOffset(p.PositiveOffset)
	point.Positive().BucketCounts().FromRaw(p.Counts[1:])
	return md
}

func TestMetricCases_HistogramContribution(t *testing.T) {
	for _, tc := range readMetricCases[histogramCase](t, "histogram.json") {
		t.Run(tc.Name, func(t *testing.T) {
			accumulator := newDistributionAccumulator()
			var previous *histogramPoint
			for _, p := range tc.Points {
				point := p.stored()
				accumulator.add(point, previous)
				previous = point
			}
			var mass float64
			for _, bucket := range accumulator.buckets {
				mass += bucket.count
			}
			want := make([]distributionBucket, len(tc.Buckets))
			for i, b := range tc.Buckets {
				if b.Zero {
					want[i] = distributionBucket{low: -float64(b.ZeroThreshold), high: float64(b.ZeroThreshold), count: b.Count}
					continue
				}
				base := math.Pow(2, math.Pow(2, -float64(b.Scale)))
				want[i] = distributionBucket{
					low: math.Pow(base, float64(b.Index)), high: math.Pow(base, float64(b.Index+1)),
					count: b.Count, logarithmic: true,
				}
			}
			if !slices.Equal(accumulator.buckets, want) {
				t.Errorf("buckets = %+v, want %+v", accumulator.buckets, want)
			}
			if accumulator.totalCount != float64(tc.TotalCount) {
				t.Errorf("totalCount = %v, want %v", accumulator.totalCount, float64(tc.TotalCount))
			}
			if mass != tc.BucketMass {
				t.Errorf("bucket mass = %v, want %v", mass, tc.BucketMass)
			}
			var mean *float64
			if stats := accumulator.stats(); stats != nil {
				mean = stats.Mean
			}
			assertCaseFloat(t, "mean", mean, tc.Mean.float())
		})
	}
}

func TestMetricCases_HistogramThroughStorage(t *testing.T) {
	for _, tc := range readMetricCases[histogramCase](t, "histogram.json") {
		t.Run(tc.Name, func(t *testing.T) {
			s := openTestStorage(t, Options{})
			ctx := context.Background()
			exportAt := func(i int) time.Time { return metricCaseEpoch.Add(time.Duration(i+1) * time.Minute) }
			for i, p := range tc.Points {
				s.AddMetrics(ctx, p.metrics(exportAt(i)))
			}
			s.Sync()
			from, to := metricCaseEpoch, exportAt(len(tc.Points))

			points, err := s.MetricPoints(ctx, "svc", "latency", from, to)
			if err != nil {
				t.Fatal(err)
			}
			if len(points) != len(tc.SQLCountDeltas) {
				t.Fatalf("got %d points, want %d", len(points), len(tc.SQLCountDeltas))
			}
			for i, want := range tc.SQLCountDeltas {
				assertCaseFloat(t, fmt.Sprintf("point %d count delta", i), points[i].Count, want.float())
				assertCaseFloat(t, fmt.Sprintf("point %d sum delta", i), points[i].Sum, tc.SQLSumDeltas[i].float())
			}

			stats, err := s.MetricDistributionStats(ctx, "svc", "latency", []string{}, from, to, "")
			if err != nil {
				t.Fatal(err)
			}
			if tc.TotalCount == 0 {
				if len(stats) != 0 {
					t.Fatalf("got statistics for a window without observations: %+v", stats)
				}
				return
			}
			if len(stats) != 1 {
				t.Fatalf("got %d groups, want 1", len(stats))
			}
			if float64(stats[0].Stats.Count) != float64(tc.TotalCount) {
				t.Errorf("count = %d, want %v", stats[0].Stats.Count, float64(tc.TotalCount))
			}
			assertCaseFloat(t, "mean", stats[0].Stats.Mean, tc.Mean.float())
		})
	}
}
