package config

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestDefaults_AppliedWhenFileMissing(t *testing.T) {
	t.Setenv(EnvConfigFile, filepath.Join(t.TempDir(), "missing.toml"))
	cfg, _, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.HTTPAddr != DefaultHTTPAddr {
		t.Errorf("HTTPAddr = %q, want %q", cfg.HTTPAddr, DefaultHTTPAddr)
	}
	if cfg.Storage.Retention != DefaultStorageRetention {
		t.Errorf("Storage.Retention = %q, want %q", cfg.Storage.Retention, DefaultStorageRetention)
	}
	if cfg.Storage.MaxSize != DefaultStorageMaxSize {
		t.Errorf("Storage.MaxSize = %q, want %q", cfg.Storage.MaxSize, DefaultStorageMaxSize)
	}
	if cfg.Storage.MemoryLimit != DefaultStorageMemoryLimit {
		t.Errorf("Storage.MemoryLimit = %q, want %q", cfg.Storage.MemoryLimit, DefaultStorageMemoryLimit)
	}
	if cfg.Storage.Path != "" {
		t.Errorf("Storage.Path = %q, want empty default", cfg.Storage.Path)
	}
	if cfg.LogLevel != DefaultLogLevel {
		t.Errorf("LogLevel = %q, want %q", cfg.LogLevel, DefaultLogLevel)
	}
	if cfg.UI.RenderWindowMax != DefaultRenderWindowMax {
		t.Errorf("UI.RenderWindowMax = %d, want %d", cfg.UI.RenderWindowMax, DefaultRenderWindowMax)
	}
}

// TestDefaultHTTPAddr_IsLoopback pins the literal value (not just equality
// with the constant) so a future edit can't silently widen the unauthenticated
// GraphQL/UI listener back to all interfaces the way ":4319" used to.
func TestDefaultHTTPAddr_IsLoopback(t *testing.T) {
	if DefaultHTTPAddr != "127.0.0.1:4319" {
		t.Errorf("DefaultHTTPAddr = %q, want a loopback-bound address (127.0.0.1:4319)", DefaultHTTPAddr)
	}
}

func TestLoad_MergesPartialFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	body := `
http = ":15000"
debug = true

[storage]
retention = "24h"
max_size = "1GB"
memory_limit = "256MB"
`
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	cfg, gotPath, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if gotPath != path {
		t.Errorf("path = %q, want %q", gotPath, path)
	}
	if cfg.HTTPAddr != ":15000" {
		t.Errorf("HTTPAddr = %q, want :15000", cfg.HTTPAddr)
	}
	if cfg.Storage.Retention != "24h" {
		t.Errorf("Storage.Retention = %q, want 24h", cfg.Storage.Retention)
	}
	if cfg.Storage.MaxSize != "1GB" {
		t.Errorf("Storage.MaxSize = %q, want 1GB", cfg.Storage.MaxSize)
	}
	if cfg.Storage.MemoryLimit != "256MB" {
		t.Errorf("Storage.MemoryLimit = %q, want 256MB", cfg.Storage.MemoryLimit)
	}
	if !cfg.Debug {
		t.Errorf("Debug = false, want true")
	}
	// Untouched fields keep defaults.
	if cfg.OTLPGRPCAddr != DefaultOTLPGRPCAddr {
		t.Errorf("OTLPGRPCAddr = %q, want default %q", cfg.OTLPGRPCAddr, DefaultOTLPGRPCAddr)
	}
	if len(cfg.Exporters) != 0 {
		t.Errorf("Exporters = %+v, want none by default", cfg.Exporters)
	}
	if cfg.LogLevel != DefaultLogLevel {
		t.Errorf("LogLevel = %q, want default %q", cfg.LogLevel, DefaultLogLevel)
	}
}

func TestLoad_Exporters(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	body := `
[exporters.primary]
url = "https://upstream.example.com:4317"
protocol = "grpc"
metrics_temporality = "delta"

[exporters.primary.batch]
enabled = true
flush_timeout = "1s"
sizer = "bytes"
min_size = 1024
max_size = 4096

[exporters.primary.auth]
type = "headers"

[exporters.primary.auth.headers]
Authorization = "Bearer abc"
X-Api-Key = "secret"

[exporters.backup]
url = "http://backup.example.com:4318"
protocol = "http"
`
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	cfg, _, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := map[string]ExporterConfig{
		"primary": {
			URL:                "https://upstream.example.com:4317",
			Protocol:           "grpc",
			MetricsTemporality: "delta",
			Batch:              ExporterBatchConfig{Enabled: true, FlushTimeout: "1s", Sizer: "bytes", MinSize: 1024, MaxSize: 4096},
			Auth: ExporterAuthConfig{
				Type:    "headers",
				Headers: map[string]string{"Authorization": "Bearer abc", "X-Api-Key": "secret"},
			},
		},
		"backup": {
			URL:      "http://backup.example.com:4318",
			Protocol: "http",
		},
	}
	if !reflect.DeepEqual(cfg.Exporters, want) {
		t.Errorf("Exporters =\n %+v\nwant\n %+v", cfg.Exporters, want)
	}
}

func TestLoad_RejectsLegacyProxySection(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	body := `
[proxy]
url = "https://upstream.example.com:4317"
protocol = "grpc"
`
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	_, _, err := Load()
	if err == nil {
		t.Fatal("Load accepted [proxy], want an unknown-key error")
	}
	if !strings.Contains(err.Error(), "proxy.url") {
		t.Errorf("error %q should name the rejected proxy keys", err)
	}
}

func TestLoad_UIRenderWindowMax(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	body := `
[ui]
render_window_max = 200
`
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	cfg, _, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.UI.RenderWindowMax != 200 {
		t.Errorf("UI.RenderWindowMax = %d, want 200", cfg.UI.RenderWindowMax)
	}
}

func TestLoad_UnknownKeyRejected(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	body := `
http = ":4319"
htttp = ":9999"  # typo
some_other = 42
`
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	_, _, err := Load()
	if err == nil {
		t.Fatal("Load returned nil for config with unknown keys")
	}
	msg := err.Error()
	if !strings.Contains(msg, "unknown keys") {
		t.Errorf("error message = %q, want it to mention 'unknown keys'", msg)
	}
	if !strings.Contains(msg, "htttp") || !strings.Contains(msg, "some_other") {
		t.Errorf("error message = %q, want both unknown keys listed", msg)
	}
}

func TestLoad_ParseError(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.toml")
	if err := os.WriteFile(path, []byte("not valid = = toml\n"), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	t.Setenv(EnvConfigFile, path)

	_, _, err := Load()
	if err == nil {
		t.Fatal("Load returned nil error for invalid TOML")
	}
	if !strings.Contains(err.Error(), "parse") {
		t.Errorf("error message = %q, want it to mention 'parse'", err.Error())
	}
}

func TestDefaultPath_HonoursOverride(t *testing.T) {
	t.Setenv(EnvConfigFile, "/tmp/explicit.toml")
	got, err := DefaultPath()
	if err != nil {
		t.Fatalf("DefaultPath: %v", err)
	}
	if got != "/tmp/explicit.toml" {
		t.Errorf("DefaultPath = %q, want /tmp/explicit.toml", got)
	}
}

func TestParseRetention(t *testing.T) {
	tests := []struct {
		in      string
		want    time.Duration
		wantErr bool
	}{
		{in: "7d", want: 7 * 24 * time.Hour},
		{in: "1.5d", want: 36 * time.Hour},
		{in: "168h", want: 168 * time.Hour},
		{in: "24h30m", want: 24*time.Hour + 30*time.Minute},
		{in: "", wantErr: true},
		{in: "not-a-duration", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.in, func(t *testing.T) {
			got, err := ParseRetention(tc.in)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ParseRetention(%q) = %v, want error", tc.in, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseRetention(%q): %v", tc.in, err)
			}
			if got != tc.want {
				t.Errorf("ParseRetention(%q) = %v, want %v", tc.in, got, tc.want)
			}
		})
	}
}

func TestParseMaxSize(t *testing.T) {
	tests := []struct {
		in      string
		want    int64
		wantErr bool
	}{
		{in: "4GB", want: 4_000_000_000},
		{in: "4GiB", want: 4 << 30},
		{in: "512MB", want: 512_000_000},
		{in: "512MiB", want: 512 << 20},
		{in: "10KB", want: 10_000},
		{in: "10KiB", want: 10 << 10},
		{in: "1024", want: 1024},
		{in: "", wantErr: true},
		{in: "not-a-size", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.in, func(t *testing.T) {
			got, err := ParseMaxSize(tc.in)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ParseMaxSize(%q) = %v, want error", tc.in, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseMaxSize(%q): %v", tc.in, err)
			}
			if got != tc.want {
				t.Errorf("ParseMaxSize(%q) = %d, want %d", tc.in, got, tc.want)
			}
		})
	}
}

func TestParseMemoryLimit(t *testing.T) {
	tests := []struct {
		in      string
		want    int64
		wantErr bool
	}{
		{in: "512MB", want: 512_000_000},
		{in: "512MiB", want: 512 << 20},
		{in: "1GiB", want: 1 << 30},
		{in: "1024", want: 1024},
		{in: "", wantErr: true},
		{in: "not-a-size", wantErr: true},
		{in: "0", wantErr: true},
		{in: "-1MB", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.in, func(t *testing.T) {
			got, err := ParseMemoryLimit(tc.in)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ParseMemoryLimit(%q) = %v, want error", tc.in, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseMemoryLimit(%q): %v", tc.in, err)
			}
			if got != tc.want {
				t.Errorf("ParseMemoryLimit(%q) = %d, want %d", tc.in, got, tc.want)
			}
		})
	}
}

func TestDefaultStoragePath_HonoursXDGDataHome(t *testing.T) {
	t.Setenv("XDG_DATA_HOME", "/tmp/xdg-data")
	got, err := DefaultStoragePath()
	if err != nil {
		t.Fatalf("DefaultStoragePath: %v", err)
	}
	want := filepath.Join("/tmp/xdg-data", configDir, "otelop.duckdb")
	if got != want {
		t.Errorf("DefaultStoragePath = %q, want %q", got, want)
	}
}

func TestDefaultPath_HonoursXDG(t *testing.T) {
	t.Setenv(EnvConfigFile, "")
	t.Setenv("XDG_CONFIG_HOME", "/tmp/xdg")
	got, err := DefaultPath()
	if err != nil {
		t.Fatalf("DefaultPath: %v", err)
	}
	want := filepath.Join("/tmp/xdg", configDir, configFilename)
	if got != want {
		t.Errorf("DefaultPath = %q, want %q", got, want)
	}
}

func TestLoadSelfTelemetry(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.toml")
	if err := os.WriteFile(path, []byte("[self_telemetry.metrics]\nenabled=true\ninterval='2s'\n"), 0600); err != nil {
		t.Fatal(err)
	}
	cfg, err := loadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	m := cfg.SelfTelemetry.Metrics
	if m.Enabled == nil || !*m.Enabled || time.Duration(m.Interval) != 2*time.Second || !m.Runtime {
		t.Fatalf("metrics = %+v", m)
	}
}
