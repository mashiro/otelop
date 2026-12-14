package storage

import (
	"context"
	"sync/atomic"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
)

// Keep process totals even before the local receiver and SDK are ready.
// Each enqueue updates one counter. Deriving attempts from the two outcomes
// keeps a concurrent collection from counting a drop without its attempt.
type writeQueueStats struct {
	accepted atomic.Int64
	dropped  atomic.Int64
	lastDrop atomic.Int64
}

func (q *writeQueueStats) drop() {
	q.dropped.Add(1)
	now := time.Now().Unix()
	for prev := q.lastDrop.Load(); prev < now; prev = q.lastDrop.Load() {
		if q.lastDrop.CompareAndSwap(prev, now) {
			break
		}
	}
}

func (s *Storage) registerQueueTelemetry(meter metric.Meter) error {
	depth, err := meter.Int64ObservableGauge("otelop.storage.queue.depth",
		metric.WithUnit("{item}"), metric.WithDescription("Current number of items waiting in a storage queue"))
	if err != nil {
		return err
	}
	capacity, err := meter.Int64ObservableGauge("otelop.storage.queue.capacity",
		metric.WithUnit("{item}"), metric.WithDescription("Maximum number of items waiting in the write queue"))
	if err != nil {
		return err
	}
	attempts, err := meter.Int64ObservableCounter("otelop.storage.queue.attempts",
		metric.WithUnit("{batch}"), metric.WithDescription("Write batches submitted, including drops, by signal"))
	if err != nil {
		return err
	}
	dropped, err := meter.Int64ObservableCounter("otelop.storage.queue.dropped",
		metric.WithUnit("{item}"), metric.WithDescription("Write batches or post-commit notifications dropped from a full queue"))
	if err != nil {
		return err
	}
	lastDrop, err := meter.Int64ObservableGauge("otelop.storage.queue.last_drop_time",
		metric.WithUnit("s"), metric.WithDescription("Unix time of the most recent write batch drop by signal"))
	if err != nil {
		return err
	}

	_, err = meter.RegisterCallback(func(_ context.Context, o metric.Observer) error {
		write := metric.WithAttributes(attribute.String("queue", "write"))
		o.ObserveInt64(depth, int64(len(s.queue)), write)
		o.ObserveInt64(capacity, int64(cap(s.queue)), write)
		for i := range s.writeStats {
			q := &s.writeStats[i]
			attrs := metric.WithAttributes(attribute.String("queue", "write"), attribute.String("signal", writerMsgSignal(writerMsgKind(i))))
			lost := q.dropped.Load()
			o.ObserveInt64(dropped, lost, attrs)
			o.ObserveInt64(attempts, lost+q.accepted.Load(), attrs)
			if ts := q.lastDrop.Load(); ts != 0 {
				o.ObserveInt64(lastDrop, ts, attrs)
			}
		}
		if s.commitCh != nil {
			o.ObserveInt64(depth, int64(len(s.commitCh)), metric.WithAttributes(attribute.String("queue", "commit")))
			for i := range s.commitDrops {
				if lost := s.commitDrops[i].Load(); lost != 0 {
					o.ObserveInt64(dropped, lost, metric.WithAttributes(attribute.String("queue", "commit"), attribute.String("signal", signalKindName(SignalKind(i)))))
				}
			}
		}
		return nil
	}, depth, capacity, attempts, dropped, lastDrop)
	return err
}
