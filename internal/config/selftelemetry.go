package config

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// The TOML decoder accepts integer nanoseconds for time.Duration. Require a
// duration string so a missing unit cannot start a nanosecond export loop.
type MetricsInterval time.Duration

func (d *MetricsInterval) UnmarshalTOML(value any) error {
	text, ok := value.(string)
	if !ok {
		return fmt.Errorf("expected a duration string with units, such as %q", "10s")
	}
	interval, err := time.ParseDuration(text)
	if err != nil {
		return err
	}
	*d = MetricsInterval(interval)
	return nil
}

// Only an omitted enabled flag inherits the final debug flag after CLI and environment overrides.
type SelfTelemetryConfig struct {
	Metrics struct {
		Enabled  *bool           `toml:"enabled"`
		Interval MetricsInterval `toml:"interval"`
		Runtime  bool            `toml:"runtime"`
	} `toml:"metrics"`
	Traces struct {
		Enabled       *bool    `toml:"enabled"`
		SamplingRatio *float64 `toml:"sampling_ratio"`
	} `toml:"traces"`
	Logs struct {
		Enabled *bool  `toml:"enabled"`
		Level   string `toml:"level"`
	} `toml:"logs"`
}

func defaultSelfTelemetry() SelfTelemetryConfig {
	var cfg SelfTelemetryConfig
	cfg.Metrics.Interval = MetricsInterval(10 * time.Second)
	cfg.Metrics.Runtime = true
	cfg.Logs.Level = "debug"
	return cfg
}

func (cfg SelfTelemetryConfig) Validate() error {
	if cfg.Metrics.Interval <= 0 {
		return fmt.Errorf("self_telemetry.metrics.interval must be positive")
	}
	if r := cfg.Traces.SamplingRatio; r != nil && (math.IsNaN(*r) || *r < 0 || *r > 1) {
		return fmt.Errorf("self_telemetry.traces.sampling_ratio must be between 0 and 1")
	}
	switch strings.ToLower(cfg.Logs.Level) {
	case "debug", "info", "warn", "error":
		return nil
	default:
		return fmt.Errorf("self_telemetry.logs.level must be debug, info, warn or error")
	}
}
