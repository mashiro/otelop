package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/mashiro/otelop/internal/banner"
	"github.com/mashiro/otelop/internal/config"
	otelruntime "github.com/mashiro/otelop/internal/runtime"
)

func infoCommand(version string) *cli.Command {
	cfg, cfgPath, cfgErr := config.Load()

	return &cli.Command{
		Name:   "info",
		Usage:  "Show resolved configuration",
		Before: configLoadErrorBefore(cfgErr),
		// Shares start's flag set so a flag/env var override shown here is
		// guaranteed to match what `otelop start` would actually resolve.
		Flags: configFlags(cfg),
		Action: func(_ context.Context, cmd *cli.Command) error {
			opts := runtimeOptionsFromCmd(cmd, cfg, version)
			if err := otelruntime.Validate(opts); err != nil {
				return err
			}
			return printInfoResolved(cmd.Writer, cfgPath, opts)
		},
		Description: configDescription(cfgPath),
	}
}

// printInfoResolved renders the configuration resolved from CLI flags,
// environment variables, the TOML file, and built-in defaults — the same
// precedence `otelop start` applies. It deliberately does not inspect a
// running instance or the database; runtime information belongs to `otelop
// status`.
func printInfoResolved(w io.Writer, cfgPath string, opts otelruntime.Options) error {
	cfgDisplay := cfgPath
	if !fileExists(cfgPath) {
		cfgDisplay = cfgPath + " (not found)"
	}

	storagePath, err := otelruntime.ResolveStoragePath(opts.StoragePath)
	if err != nil {
		return err
	}

	tel := opts.Telemetry()
	rows := banner.Rows{
		{Label: "Config file", Value: cfgDisplay},
		{Label: "Web UI", Value: "http://" + banner.WebUIDisplay(opts.HTTPAddr)},
		{Label: "OTLP gRPC", Value: opts.OTLPGRPCAddr},
		{Label: "OTLP HTTP", Value: opts.OTLPHTTPAddr},
	}
	summaries := banner.ExporterSummaries(opts.Exporters)
	rows = append(rows, banner.ExporterRowsWith(len(summaries), "(none)", func(i int) string {
		return banner.FormatExporter(summaries[i]) + formatExporterOptions(opts.Exporters[i])
	})...)
	rows = append(rows, banner.Rows{
		{Label: "Log level", Value: opts.LogLevel},
		{Label: "Debug", Value: strconv.FormatBool(opts.Debug)},
		{Label: "Self metrics", Value: fmt.Sprintf("enabled=%t interval=%s runtime=%t", tel.Metrics, tel.Interval, tel.Runtime)},
		{Label: "Self traces", Value: fmt.Sprintf("enabled=%t %s", tel.Traces, formatSampler(tel.SamplingRatio))},
		{Label: "Self logs", Value: fmt.Sprintf("enabled=%t level=%s", tel.Logs, strings.ToLower(tel.Level.String()))},
		{Label: "Render window max", Value: strconv.Itoa(opts.RenderWindowMax)},
		{Label: "Storage path", Value: storagePath},
		{Label: "Retention", Value: opts.Retention},
		{Label: "Max size", Value: opts.MaxSize},
		{Label: "Memory limit", Value: opts.MemoryLimit},
	}...)
	banner.Write(w, " info — configuration", rows)
	return nil
}

func formatSampler(ratio *float64) string {
	if ratio != nil {
		return fmt.Sprintf("sampling_ratio=%g", *ratio)
	}
	if strings.TrimSpace(os.Getenv("OTEL_TRACES_SAMPLER")) != "" {
		return "sampler=OTEL_TRACES_SAMPLER"
	}
	return "sampling_ratio=1"
}

// formatExporterOptions lists the per-exporter settings that differ from
// forwarding as received, e.g. " (metrics=delta, batch=on)".
func formatExporterOptions(e otelruntime.ExporterOptions) string {
	var parts []string
	if e.MetricsTemporality != "" {
		parts = append(parts, "metrics="+e.MetricsTemporality)
	}
	if e.Batch.Enabled {
		parts = append(parts, "batch=on")
	}
	if len(parts) == 0 {
		return ""
	}
	return " (" + strings.Join(parts, ", ") + ")"
}

// fileExists reports whether path exists, folding away os.Stat's error
// (permission errors included — this is cosmetic display, not a correctness
// check) so callers don't shadow an unrelated `err` in scope.
func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
