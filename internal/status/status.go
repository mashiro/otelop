// Package status reports whether otelop is running on this machine and what it
// is listening on.
package status

import (
	"context"
	"fmt"
	"io"
	"strconv"
	"time"

	"github.com/mashiro/otelop/internal/banner"
	"github.com/mashiro/otelop/internal/daemon"
	"github.com/mashiro/otelop/internal/graphqlclient"
)

// Write prints the state of the instance that meta describes. running says
// whether its process is alive, the way daemon.Running reports it. A running
// instance is asked for its live status; when that fails, the recorded
// metadata is printed instead.
func Write(ctx context.Context, w io.Writer, meta *daemon.Metadata, running bool) {
	if meta == nil {
		_, _ = fmt.Fprintln(w, "otelop is not running")
		return
	}
	if !running {
		_, _ = fmt.Fprintf(w, "otelop is not running (stale metadata for pid %d; run `otelop stop` to clean up)\n", meta.PID)
		return
	}
	payload, err := Fetch(ctx, meta.HTTPAddr)
	if err != nil {
		_, _ = fmt.Fprintf(w, "otelop is running (pid %d) — status query failed: %v\n", meta.PID, err)
		writeMetaOnly(w, meta)
		return
	}
	writeFull(w, meta, payload)
}

// Payload mirrors the Status type in internal/graphql/schema.graphql.
// Keep field names in sync when the schema changes.
type Payload struct {
	Version      string            `json:"version"`
	StartedAt    time.Time         `json:"startedAt"`
	UptimeMs     float64           `json:"uptimeMs"`
	HTTPAddr     string            `json:"httpAddr"`
	OTLPGrpcAddr string            `json:"otlpGrpcAddr"`
	OTLPHTTPAddr string            `json:"otlpHttpAddr"`
	Exporters    []daemon.Exporter `json:"exporters"`
	Debug        bool              `json:"debug"`
	LogLevel     string            `json:"logLevel"`
	DBSizeBytes  float64           `json:"dbSizeBytes"`
	Config       struct {
		TraceCount  int32  `json:"traceCount"`
		MetricCount int32  `json:"metricCount"`
		LogCount    int32  `json:"logCount"`
		StoragePath string `json:"storagePath"`
		Retention   string `json:"retention"`
		MaxSize     string `json:"maxSize"`
	} `json:"config"`
}

const queryTimeout = 3 * time.Second

const query = `{
  status {
    version
    startedAt
    uptimeMs
    httpAddr
    otlpGrpcAddr
    otlpHttpAddr
    exporters { name url protocol }
    debug
    logLevel
    dbSizeBytes
    config {
      traceCount
      metricCount
      logCount
      storagePath
      retention
      maxSize
    }
  }
}`

// Fetch asks the instance listening on httpAddr for its status.
func Fetch(ctx context.Context, httpAddr string) (*Payload, error) {
	endpoint, err := graphqlclient.LocalEndpoint(httpAddr)
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	var data struct {
		Status Payload `json:"status"`
	}
	if err := graphqlclient.Query(reqCtx, endpoint, query, nil, &data); err != nil {
		return nil, err
	}
	return &data.Status, nil
}

func writeFull(w io.Writer, meta *daemon.Metadata, s *Payload) {
	suffix := " is running"
	if s.Debug {
		suffix += " (debug)"
	}
	uptime := formatUptime(time.Duration(s.UptimeMs) * time.Millisecond)
	logFile, _ := daemon.LogFile()
	rows := banner.Rows{
		{Label: "PID", Value: strconv.Itoa(meta.PID)},
		{Label: "Version", Value: s.Version},
		{Label: "Started", Value: s.StartedAt.Local().Format(time.RFC3339) + " (up " + uptime + ")"},
		{Label: "Web UI", Value: "http://" + banner.WebUIDisplay(s.HTTPAddr)},
		{Label: "OTLP gRPC", Value: s.OTLPGrpcAddr},
		{Label: "OTLP HTTP", Value: s.OTLPHTTPAddr},
	}
	rows = append(rows, banner.ExporterRows(s.Exporters, "disabled")...)
	rows = append(rows, banner.Row{Label: "Log", Value: logFile})
	banner.Write(w, suffix, rows)
}

func writeMetaOnly(w io.Writer, meta *daemon.Metadata) {
	logFile, _ := daemon.LogFile()
	rows := banner.Rows{
		{Label: "PID", Value: strconv.Itoa(meta.PID)},
		{Label: "Version", Value: meta.Version},
		{Label: "Started", Value: meta.StartedAt.Local().Format(time.RFC3339)},
		{Label: "Web UI", Value: "http://" + banner.WebUIDisplay(meta.HTTPAddr)},
		{Label: "OTLP gRPC", Value: meta.OTLPGRPCAddr},
		{Label: "OTLP HTTP", Value: meta.OTLPHTTPAddr},
	}
	rows = append(rows, banner.ExporterRows(meta.Exporters, "disabled")...)
	rows = append(rows, banner.Row{Label: "Log", Value: logFile})
	banner.Write(w, " is running", rows)
}

func formatUptime(d time.Duration) string {
	d = d.Round(time.Second)
	if d < time.Minute {
		return d.String()
	}
	if d < time.Hour {
		return fmt.Sprintf("%dm%ds", int(d.Minutes()), int((d % time.Minute).Seconds()))
	}
	return fmt.Sprintf("%dh%dm", int(d.Hours()), int((d%time.Hour)/time.Minute))
}
