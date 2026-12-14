package collector

import (
	"context"
	"net"
	"sync/atomic"
	"testing"
	"time"

	"go.opentelemetry.io/collector/otelcol"
	"go.opentelemetry.io/collector/pdata/pmetric"

	otelopexporter "github.com/mashiro/otelop/internal/exporter"
	"github.com/mashiro/otelop/internal/selftelemetry"
)

type shutdownSink struct {
	otelopexporter.Sink
	batches atomic.Int64
}

func (s *shutdownSink) AddMetrics(ctx context.Context, md pmetric.Metrics) {
	if md.DataPointCount() > 0 && selftelemetry.MetricsAreInternal(md) && selftelemetry.TracingSuppressed(ctx) {
		s.batches.Add(1)
	}
}

func TestShutdownDeliversFinalCollectorMetrics(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	listener, err := new(net.ListenConfig).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	endpoint := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	sink := new(shutdownSink)
	col, err := New(otelopexporter.NewFactory(sink), Config{
		GRPCEndpoint: endpoint, HTTPEndpoint: "127.0.0.1:0", LogLevel: "warn",
		SelfTelemetryEndpoint: endpoint, SelfTelemetryInterval: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- col.Run(ctx) }()
	for col.GetState() != otelcol.StateRunning {
		select {
		case err := <-done:
			t.Fatalf("collector exited during startup: %v", err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-time.After(10 * time.Millisecond):
		}
	}
	if sink.batches.Load() != 0 {
		t.Fatal("unexpected periodic export")
	}
	go col.Shutdown()
	select {
	case err := <-done:
		if err != nil {
			t.Error(err)
		}
	case <-ctx.Done():
		t.Fatal("shutdown timed out")
	}
	if got := sink.batches.Load(); got != 1 {
		t.Errorf("received %d internal batches, want one final export", got)
	}
}
