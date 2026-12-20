package storage

import (
	"context"
	"database/sql"
	"testing"

	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

// TestDistributionAccumulator_SDKCumulativeStream feeds the accumulator what
// the OpenTelemetry SDK exports for a cumulative exponential histogram whose
// range keeps widening, which makes the SDK move the bucket offsets and lower
// the scale. Every export must contribute exactly the values recorded since
// the previous one, each in the bucket that covers it.
func TestDistributionAccumulator_SDKCumulativeStream(t *testing.T) {
	ctx := context.Background()
	reader := sdkmetric.NewManualReader()
	provider := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(reader),
		sdkmetric.WithView(sdkmetric.NewView(
			sdkmetric.Instrument{Name: "latency"},
			// Few buckets, so that a wider range forces a lower scale.
			sdkmetric.Stream{Aggregation: sdkmetric.AggregationBase2ExponentialHistogram{MaxSize: 8, MaxScale: 20}},
		)),
	)
	defer func() { _ = provider.Shutdown(ctx) }()
	histogram, err := provider.Meter("test").Float64Histogram("latency")
	if err != nil {
		t.Fatal(err)
	}

	batches := [][]float64{
		{10, 11, 12},
		{10.5, 11.5},
		{1.3, 100, 10.7},
		{0.013, 5000},
		{10.2, 0, 10.3},
		{0.00003, 70000000, 0},
	}
	var previous *histogramPoint
	scales := map[int64]bool{}
	offsets := map[int64]bool{}
	for i, batch := range batches {
		for _, value := range batch {
			histogram.Record(ctx, value)
		}
		var collected metricdata.ResourceMetrics
		if err := reader.Collect(ctx, &collected); err != nil {
			t.Fatal(err)
		}
		data := collected.ScopeMetrics[0].Metrics[0].Data.(metricdata.ExponentialHistogram[float64])
		if data.Temporality != metricdata.CumulativeTemporality {
			t.Fatalf("temporality = %v, want cumulative", data.Temporality)
		}
		exported := data.DataPoints[0]
		point := &histogramPoint{
			seriesKey:      1,
			temporality:    "cumulative",
			startTS:        sql.NullTime{Time: exported.StartTime, Valid: true},
			count:          sql.Null[uint64]{V: exported.Count, Valid: true},
			sum:            sql.NullFloat64{Float64: exported.Sum, Valid: true},
			layoutHash:     sql.Null[uint64]{V: uint64(exported.Scale), Valid: true},
			kind:           "exponential",
			scale:          sql.NullInt64{Int64: int64(exported.Scale), Valid: true},
			zeroThreshold:  sql.NullFloat64{Float64: exported.ZeroThreshold, Valid: true},
			zeroCount:      sql.Null[uint64]{V: exported.ZeroCount, Valid: true},
			positiveOffset: sql.NullInt64{Int64: int64(exported.PositiveBucket.Offset), Valid: true},
			positiveCounts: exported.PositiveBucket.Counts,
			negativeOffset: sql.NullInt64{Int64: int64(exported.NegativeBucket.Offset), Valid: true},
			negativeCounts: exported.NegativeBucket.Counts,
		}
		scales[point.scale.Int64] = true
		offsets[point.positiveOffset.Int64] = true

		if previous != nil {
			accumulator := newDistributionAccumulator()
			accumulator.add(point, previous)
			if accumulator.totalCount != float64(len(batch)) {
				t.Errorf("export %d: count = %v, want %d", i, accumulator.totalCount, len(batch))
			}
			var mass float64
			for _, bucket := range accumulator.buckets {
				mass += bucket.count
				var want float64
				for _, value := range batch {
					if bucket.low == bucket.high && value == bucket.low || value > bucket.low && value <= bucket.high {
						want++
					}
				}
				if bucket.count != want {
					t.Errorf("export %d: bucket (%v, %v] holds %v, want %v of %v", i, bucket.low, bucket.high, bucket.count, want, batch)
				}
			}
			if mass != float64(len(batch)) {
				t.Errorf("export %d: buckets hold %v observations, want %d", i, mass, len(batch))
			}
		}
		previous = point
	}
	if len(scales) < 3 || len(offsets) < 3 {
		t.Fatalf("the SDK used scales %v and offsets %v; the stream no longer exercises rescaling", scales, offsets)
	}
}
