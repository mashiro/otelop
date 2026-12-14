package collector

import (
	"context"
	"fmt"
	"sync"
	"time"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/extension"
	"go.opentelemetry.io/collector/service/telemetry"
)

const flushMetricsExtension = "flush_self_metrics"

// The Collector normally shuts down telemetry after its receivers. Its final
// periodic-reader export goes to that same receiver, so use the pipeline
// watcher notification immediately before receiver shutdown instead.
type metricsWatcher struct {
	component.StartFunc
	component.ShutdownFunc
	provider *localMeterProvider
}

func (*metricsWatcher) Ready() error { return nil }

func (w *metricsWatcher) NotReady() error {
	ctx, cancel := context.WithTimeout(context.Background(), selfTelemetryExportTimeoutMs*time.Millisecond)
	defer cancel()
	return w.provider.Shutdown(ctx)
}

func metricsWatcherFactory() extension.Factory {
	return extension.NewFactory(component.MustNewType(flushMetricsExtension),
		func() component.Config { return &struct{}{} },
		func(_ context.Context, set extension.Settings, _ component.Config) (extension.Extension, error) {
			provider, ok := set.MeterProvider.(*localMeterProvider)
			if !ok {
				return nil, fmt.Errorf("unexpected collector meter provider %T", set.MeterProvider)
			}
			return &metricsWatcher{provider: provider}, nil
		}, component.StabilityLevelDevelopment)
}

type localTelemetryFactory struct{ telemetry.Factory }

func (f localTelemetryFactory) CreateMeterProvider(ctx context.Context, set telemetry.MeterSettings, cfg component.Config) (telemetry.MeterProvider, error) {
	provider, err := f.Factory.CreateMeterProvider(ctx, set, cfg)
	if err != nil {
		return nil, err
	}
	return &localMeterProvider{MeterProvider: provider}, nil
}

// The service still owns cleanup if startup fails before the watcher runs.
type localMeterProvider struct {
	telemetry.MeterProvider
	once sync.Once
}

func (p *localMeterProvider) Shutdown(ctx context.Context) error {
	var err error
	p.once.Do(func() { err = p.MeterProvider.Shutdown(ctx) })
	return err
}
