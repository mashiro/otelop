package storage

import (
	"context"
	"fmt"
	"math/rand/v2"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/pmetric"
)

// bucketsResetSQL restates differenceBuckets' reset in SQL. Both decide how
// much of a point counts, so they have to agree on every pair of points: the
// derived points' counts and the window statistics' count describe the same
// observations.
func TestBucketsReset_SQLAgreesWithDistributionAccumulator(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	base := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	random := rand.New(rand.NewPCG(1, 2))
	counts := func(length, limit int) []uint64 {
		result := make([]uint64, length)
		for i := range result {
			result[i] = uint64(random.IntN(limit))
		}
		return result
	}
	grown := func(previous []uint64) []uint64 {
		result := make([]uint64, len(previous))
		for i, count := range previous {
			result[i] = count + uint64(random.IntN(2))
		}
		return result
	}
	thresholds := []float64{0, 0.25, 1, 1.2, 2, 5}

	const pairs = 400
	// The count grows by one in every pair and the start timestamp stays, so
	// only the buckets can mark a restart.
	const previousCount, count = 1000, 1001
	var firsts, seconds []pmetric.Metrics
	for i := range pairs {
		name := fmt.Sprintf("m%d", i)
		first, second := pmetric.NewMetrics(), pmetric.NewMetrics()
		if i%4 == 0 {
			previous := counts(3, 4)
			current := grown(previous)
			if random.IntN(2) == 0 {
				current = counts(3, 4)
			}
			explicitPoint(first, name, previousCount, previous, base)
			explicitPoint(second, name, count, current, base.Add(time.Minute))
		} else {
			previous := exponentialPointSpec{
				scale: int32(random.IntN(4) - 1), threshold: thresholds[random.IntN(len(thresholds))],
				zero:           uint64(random.IntN(4)),
				positiveOffset: int32(random.IntN(7) - 3), positive: counts(random.IntN(6), 3),
				negativeOffset: int32(random.IntN(7) - 3), negative: counts(random.IntN(4), 3),
			}
			current := previous
			switch random.IntN(5) {
			case 4: // the same layout, with one bucket or the zero count lower
				current.zero += uint64(random.IntN(2))
				current.positive, current.negative = grown(previous.positive), grown(previous.negative)
				lowered := [][]uint64{current.positive, current.negative}[random.IntN(2)]
				if position := random.IntN(len(lowered) + 1); position < len(lowered) && lowered[position] > 0 {
					lowered[position]--
				} else if current.zero > 0 {
					current.zero--
				}
			case 0: // an unrelated point
				current = exponentialPointSpec{
					scale: int32(random.IntN(4) - 1), threshold: thresholds[random.IntN(len(thresholds))],
					zero:           uint64(random.IntN(4)),
					positiveOffset: int32(random.IntN(7) - 3), positive: counts(random.IntN(6), 3),
					negativeOffset: int32(random.IntN(7) - 3), negative: counts(random.IntN(4), 3),
				}
			case 1: // the same layout, grown
				current.zero += uint64(random.IntN(2))
				current.positive, current.negative = grown(previous.positive), grown(previous.negative)
			case 2: // a lower scale: every bucket holds its two halves and a little more
				current.scale--
				current.zero += uint64(random.IntN(2))
				current.positiveOffset, current.positive = halved(previous.positiveOffset, previous.positive, random)
				current.negativeOffset, current.negative = halved(previous.negativeOffset, previous.negative, random)
			case 3: // a larger zero threshold that takes everything in
				current.threshold = 1 << 20
				current.zero = previous.zero + sumUint64(previous.positive) + sumUint64(previous.negative) + uint64(random.IntN(2))
				current.positive, current.negative = nil, nil
				if random.IntN(2) == 0 {
					current.threshold = thresholds[random.IntN(len(thresholds))]
				}
			}
			exponentialPoint(first, name, previousCount, previous, base)
			exponentialPoint(second, name, count, current, base.Add(time.Minute))
		}
		firsts, seconds = append(firsts, first), append(seconds, second)
	}
	for _, batch := range [][]pmetric.Metrics{firsts, seconds} {
		for _, md := range batch {
			s.AddMetrics(ctx, md)
			s.Sync()
		}
	}

	from, to := base, base.Add(time.Hour)
	var differenced, whole int
	for i := range pairs {
		name := fmt.Sprintf("m%d", i)
		points, err := s.MetricPoints(ctx, "svc", name, from, to)
		if err != nil {
			t.Fatal(err)
		}
		if len(points) != 2 || points[1].Count == nil {
			t.Fatalf("%s: points = %+v, want both points, the second with a count", name, points)
		}
		delta := *points[1].Count
		stats, err := s.MetricDistributionStats(ctx, "svc", name, []string{}, from, to, "")
		if err != nil {
			t.Fatal(err)
		}
		if len(stats) != 1 {
			t.Fatalf("%s: %d distribution groups, want 1", name, len(stats))
		}
		if float64(stats[0].Stats.Count) != delta {
			t.Errorf("%s: count_delta = %v, distribution count = %v", name, delta, stats[0].Stats.Count)
		}
		switch delta {
		case 1:
			differenced++
		case count:
			whole++
		default:
			t.Errorf("%s: count_delta = %v, want 1 or %d", name, delta, count)
		}
	}
	// Both outcomes have to be well represented for the agreement to mean anything.
	if differenced < pairs/5 || whole < pairs/5 {
		t.Errorf("differenced = %d, taken whole = %d of %d pairs", differenced, whole, pairs)
	}
}

type exponentialPointSpec struct {
	scale                          int32
	threshold                      float64
	zero                           uint64
	positiveOffset, negativeOffset int32
	positive, negative             []uint64
}

// halved lays buckets out one scale lower, with up to one more observation
// in each.
func halved(offset int32, counts []uint64, random *rand.Rand) (int32, []uint64) {
	if len(counts) == 0 {
		return offset >> 1, nil
	}
	low := offset >> 1
	result := make([]uint64, (offset+int32(len(counts))-1)>>1-low+1)
	for i, count := range counts {
		result[(offset+int32(i))>>1-low] += count
	}
	for i := range result {
		result[i] += uint64(random.IntN(2))
	}
	return low, result
}

func histogramMetric(md pmetric.Metrics, name string) pmetric.Metric {
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName(name)
	return metric
}

func explicitPoint(md pmetric.Metrics, name string, count uint64, counts []uint64, ts time.Time) {
	histogram := histogramMetric(md, name).SetEmptyHistogram()
	histogram.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	point := histogram.DataPoints().AppendEmpty()
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	point.SetCount(count)
	point.SetSum(float64(count))
	point.ExplicitBounds().FromRaw([]float64{10, 20})
	point.BucketCounts().FromRaw(counts)
}

func exponentialPoint(md pmetric.Metrics, name string, count uint64, spec exponentialPointSpec, ts time.Time) {
	histogram := histogramMetric(md, name).SetEmptyExponentialHistogram()
	histogram.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	point := histogram.DataPoints().AppendEmpty()
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	point.SetCount(count)
	point.SetSum(float64(count))
	point.SetScale(spec.scale)
	point.SetZeroThreshold(spec.threshold)
	point.SetZeroCount(spec.zero)
	point.Positive().SetOffset(spec.positiveOffset)
	point.Positive().BucketCounts().FromRaw(spec.positive)
	point.Negative().SetOffset(spec.negativeOffset)
	point.Negative().BucketCounts().FromRaw(spec.negative)
}
