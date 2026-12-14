package storage

import (
	"testing"
	"time"

	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

func TestWriteQueueTelemetry(t *testing.T) {
	// No consumer: the test controls exactly when the queue regains capacity.
	s := &Storage{queue: make(chan writerMsg, 1), commitCh: make(chan commitJob, 1)}
	ctx := t.Context()
	now := time.Now()
	logs := buildLog([16]byte{1}, "body", "service", now)
	s.AddLogs(ctx, logs)
	s.AddMetrics(ctx, buildGaugeWithAttrs("load", "svc", 1, now, nil))
	s.AddMetrics(ctx, buildGaugeWithAttrs("load", "svc", 2, now, nil))
	s.AddTraces(ctx, buildTraces([16]byte{1}, [16]byte{2}, [8]byte{3}, "trace", now))
	s.dispatchCommit(ctx, CommitEvent{Kind: KindLogs})
	s.dispatchCommit(ctx, CommitEvent{Kind: KindLogs})
	if s.telemetry.Load() != nil {
		t.Fatal("SDK enabled without registration")
	}

	reader := sdkmetric.NewManualReader()
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	defer func() { _ = provider.Shutdown(ctx) }()
	if err := s.registerQueueTelemetry(provider.Meter("test")); err != nil {
		t.Fatal(err)
	}
	collect := func() map[string]int64 {
		t.Helper()
		var rm metricdata.ResourceMetrics
		if err := reader.Collect(ctx, &rm); err != nil {
			t.Fatal(err)
		}
		values := map[string]int64{}
		for _, scope := range rm.ScopeMetrics {
			for _, m := range scope.Metrics {
				var points []metricdata.DataPoint[int64]
				switch data := m.Data.(type) {
				case metricdata.Sum[int64]:
					if !data.IsMonotonic || data.Temporality != metricdata.CumulativeTemporality {
						t.Fatalf("counter %s: %+v", m.Name, data)
					}
					points = data.DataPoints
				case metricdata.Gauge[int64]:
					points = data.DataPoints
				}
				for _, p := range points {
					q, _ := p.Attributes.Value("queue")
					signal, _ := p.Attributes.Value("signal")
					values[m.Name+"/"+q.AsString()+"/"+signal.AsString()] = p.Value
				}
			}
		}
		return values
	}
	check := func(values map[string]int64, name string, want int64) {
		t.Helper()
		if got, ok := values["otelop.storage.queue."+name]; !ok || got != want {
			t.Errorf("%s = %d (present=%t), want %d", name, got, ok, want)
		}
	}
	full := collect()
	check(full, "depth/write/", 1)
	check(full, "capacity/write/", 1)
	check(full, "attempts/write/logs", 1)
	check(full, "attempts/write/metrics", 2)
	check(full, "attempts/write/traces", 1)
	check(full, "dropped/write/logs", 0)
	check(full, "dropped/write/metrics", 2)
	check(full, "dropped/write/traces", 1)
	check(full, "dropped/commit/logs", 1)
	if _, ok := full["otelop.storage.queue.last_drop_time/write/logs"]; ok {
		t.Error("commit loss reported as a write drop")
	}
	last := full["otelop.storage.queue.last_drop_time/write/metrics"]
	if last < now.Unix() || last > time.Now().Unix() {
		t.Fatalf("drop time %d", last)
	}
	if first := <-s.queue; first.kind != msgLogs {
		t.Fatal("queued batch replaced")
	}
	s.AddMetrics(ctx, buildGaugeWithAttrs("load", "svc", 3, now, nil))
	if next := <-s.queue; next.kind != msgMetrics {
		t.Fatal("new batch was not accepted after recovery")
	}
	recovered := collect()
	check(recovered, "depth/write/", 0)
	check(recovered, "attempts/write/metrics", 3)
	check(recovered, "dropped/write/metrics", 2)
	check(recovered, "last_drop_time/write/metrics", last)
}
