package selftelemetry

import (
	"bytes"
	"context"
	"log/slog"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/plog/plogotlp"
	"go.opentelemetry.io/collector/pdata/pmetric/pmetricotlp"
	"go.opentelemetry.io/collector/pdata/ptrace/ptraceotlp"
	"go.opentelemetry.io/contrib/instrumentation/runtime"
	"go.opentelemetry.io/otel"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc"
)

type metricsSink struct {
	pmetricotlp.UnimplementedGRPCServer
	runtime  atomic.Bool
	received chan struct{}
}

func (s *metricsSink) Export(_ context.Context, r pmetricotlp.ExportRequest) (pmetricotlp.ExportResponse, error) {
	scopes := r.Metrics().ResourceMetrics().At(0).ScopeMetrics()
	for i := 0; i < scopes.Len(); i++ {
		if scopes.At(i).Scope().Name() == runtime.ScopeName {
			s.runtime.Store(true)
		}
	}
	select {
	case s.received <- struct{}{}:
	default:
	}
	return pmetricotlp.NewExportResponse(), nil
}

type logsSink struct {
	plogotlp.UnimplementedGRPCServer
	count atomic.Int64
}

func (s *logsSink) Export(_ context.Context, r plogotlp.ExportRequest) (plogotlp.ExportResponse, error) {
	s.count.Add(int64(r.Logs().LogRecordCount()))
	return plogotlp.NewExportResponse(), nil
}

type tracesSink struct {
	ptraceotlp.UnimplementedGRPCServer
	count atomic.Int64
}

func (s *tracesSink) Export(_ context.Context, r ptraceotlp.ExportRequest) (ptraceotlp.ExportResponse, error) {
	s.count.Add(int64(r.Traces().SpanCount()))
	return ptraceotlp.NewExportResponse(), nil
}

func TestSignalExports(t *testing.T) {
	for _, tc := range []struct {
		name         string
		opts         Options
		sampler, arg string
		spans, logs  int64
	}{
		{"metrics", Options{Metrics: true, Interval: 20 * time.Millisecond}, "", "", 0, 0},
		{"logs", Options{Logs: true, Level: slog.LevelWarn}, "", "", 0, 1},
		{"SDK default", Options{Traces: true}, "", "", 1, 0},
		{"SDK always off", Options{Traces: true}, "always_off", "", 0, 0},
		{"SDK ratio", Options{Traces: true}, "traceidratio", "0", 0, 0},
		{"explicit one", Options{Traces: true, SamplingRatio: new(1.0)}, "always_off", "", 1, 0},
		{"combined", Options{Metrics: true, Runtime: true, Interval: 20 * time.Millisecond, Traces: true, SamplingRatio: new(0.0), Logs: true, Level: slog.LevelDebug}, "always_on", "", 0, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("OTEL_TRACES_SAMPLER", tc.sampler)
			t.Setenv("OTEL_TRACES_SAMPLER_ARG", tc.arg)
			listener, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			server := grpc.NewServer()
			metrics := &metricsSink{received: make(chan struct{}, 1)}
			logs := new(logsSink)
			traces := new(tracesSink)
			pmetricotlp.RegisterGRPCService(server, metrics)
			plogotlp.RegisterGRPCService(server, logs)
			ptraceotlp.RegisterGRPCService(server, traces)
			go func() { _ = server.Serve(listener) }()
			defer server.Stop()
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			mp, tp := otel.GetMeterProvider(), otel.GetTracerProvider()
			result, err := Setup(ctx, listener.Addr().String(), tc.opts)
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if err := result.Shutdown(ctx); err != nil {
					t.Error(err)
				}
				if mp != otel.GetMeterProvider() || tp != otel.GetTracerProvider() {
					t.Error("providers not restored")
				}
				if traces.count.Load() != tc.spans || logs.count.Load() != tc.logs || metrics.runtime.Load() != tc.opts.Runtime {
					t.Errorf("spans=%d logs=%d runtime=%t", traces.count.Load(), logs.count.Load(), metrics.runtime.Load())
				}
			}()
			if (mp != otel.GetMeterProvider()) != tc.opts.Metrics || (tp != otel.GetTracerProvider()) != tc.opts.Traces || (result.LogHandler != nil) != tc.opts.Logs {
				t.Fatal("unexpected providers")
			}
			_, span := otel.Tracer("test").Start(ctx, "sample")
			span.End()
			if result.LogHandler != nil {
				var output bytes.Buffer
				stderr := slog.NewTextHandler(&output, &slog.HandlerOptions{Level: slog.LevelInfo})
				l := slog.New(slog.NewMultiHandler(stderr, result.LogHandler)).WithGroup("test").With("id", 1)
				l.Debug("debug")
				l.Warn("warn")
				l.ErrorContext(SuppressTracing(ctx), "internal")
				if got := output.String(); strings.Contains(got, "msg=debug") || !strings.Contains(got, "msg=warn") || !strings.Contains(got, "msg=internal") {
					t.Errorf("ordinary log output = %q", got)
				}
			}
			if tc.opts.Metrics {
				c, err := otel.Meter("test").Int64Counter("counter")
				if err != nil {
					t.Fatal(err)
				}
				c.Add(ctx, 1)
				select {
				case <-metrics.received:
				case <-ctx.Done():
					t.Fatal("no periodic metrics")
				}
			}
		})
	}
}

func TestTraceSampling(t *testing.T) {
	sampler := traceSampler(0.1)
	// TraceIDRatioBased uses the low 64 bits. Pick IDs on opposite sides of 10%.
	for _, tc := range []struct {
		highByte byte
		want     sdktrace.SamplingDecision
	}{
		{0x10, sdktrace.RecordAndSample}, {0x20, sdktrace.Drop},
	} {
		p := sdktrace.SamplingParameters{ParentContext: t.Context(), TraceID: trace.TraceID{8: tc.highByte}}
		if got := sampler.ShouldSample(p).Decision; got != tc.want {
			t.Errorf("id %s: decision %v, want %v", p.TraceID, got, tc.want)
		}
	}
	parent := trace.NewSpanContext(trace.SpanContextConfig{TraceID: trace.TraceID{1}, SpanID: trace.SpanID{1}, TraceFlags: trace.FlagsSampled})
	p := sdktrace.SamplingParameters{ParentContext: trace.ContextWithRemoteSpanContext(t.Context(), parent), TraceID: parent.TraceID()}
	if traceSampler(0).ShouldSample(p).Decision != sdktrace.RecordAndSample {
		t.Error("sampled parent ignored")
	}
}
