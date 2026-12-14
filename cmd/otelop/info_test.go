package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/mashiro/otelop/internal/config"
)

// isolateInfoEnv points config.Load and storage-path resolution at
// throwaway temp locations so tests don't depend on (or pollute) the
// developer's machine.
func isolateInfoEnv(t *testing.T, cfgPath string) {
	t.Helper()
	clearConfigEnv(t)
	t.Setenv("OTEL_TRACES_SAMPLER", "")
	t.Setenv(config.EnvConfigFile, cfgPath)
	t.Setenv("XDG_DATA_HOME", filepath.Join(t.TempDir(), "xdg-data"))
}

func TestInfoCommand_ConfigOverrides(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.toml")
	dbPath := filepath.Join(dir, "otelop.duckdb")
	body := fmt.Sprintf(`
http = ":15000"
otlp_grpc = "0.0.0.0:15001"
otlp_http = "0.0.0.0:15002"
log_level = "debug"
debug = true

[exporters.primary]
url = "https://upstream.example.com:4317"
protocol = "grpc"
metrics_temporality = "delta"

[exporters.primary.batch]
enabled = true

[exporters.backup]
url = "https://backup.example.com"
protocol = "http"

[storage]
path = %q
retention = "24h"
max_size = "1GB"
memory_limit = "256MB"

[ui]
render_window_max = 250
`, dbPath)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	isolateInfoEnv(t, cfgPath)

	stdout, _, err := runTestApp("info")
	if err != nil {
		t.Fatalf("run info: %v", err)
	}

	for _, want := range []string{
		cfgPath,
		"http://localhost:15000",
		"0.0.0.0:15001",
		"0.0.0.0:15002",
		"backup: HTTP https://backup.example.com\n",
		"primary: GRPC https://upstream.example.com:4317 (metrics=delta, batch=on)",
		"debug",
		"true",
		dbPath,
		"24h",
		"1GB",
		"256MB",
		"250",
	} {
		if !strings.Contains(stdout, want) {
			t.Errorf("output missing %q\noutput:\n%s", want, stdout)
		}
	}
	if strings.Contains(stdout, "not found") {
		t.Errorf("output should not mark the config file as not found:\n%s", stdout)
	}
}

func TestInfoCommand_ValidatesRenderWindowMax(t *testing.T) {
	dir := t.TempDir()
	isolateInfoEnv(t, filepath.Join(dir, "missing.toml"))

	_, _, err := runTestApp("info", "--ui-render-window-max", "0")
	if err == nil {
		t.Fatal("run info --ui-render-window-max 0: want error, got nil")
	}
	if !strings.Contains(err.Error(), "render-window-max") {
		t.Errorf("error %q should mention render-window-max", err.Error())
	}
}

func TestInfoCommand_ValidatesExporters(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "config.toml")
	body := `
[exporters.up]
url = "https://upstream.example.com"
`
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	isolateInfoEnv(t, cfgPath)

	_, _, err := runTestApp("info")
	if err == nil {
		t.Fatal("run info with an exporter missing protocol: want error, got nil")
	}
	if !strings.Contains(err.Error(), "exporters.up: protocol is required") {
		t.Errorf("error %q should name the exporter and the missing key", err.Error())
	}
}

func TestInfoCommand_MissingConfigFile(t *testing.T) {
	dir := t.TempDir()
	missing := filepath.Join(dir, "missing.toml")
	isolateInfoEnv(t, missing)

	stdout, _, err := runTestApp("info")
	if err != nil {
		t.Fatalf("run info: %v", err)
	}

	if !strings.Contains(stdout, missing+" (not found)") {
		t.Errorf("output missing %q (not found) marker:\n%s", missing, stdout)
	}
	if !strings.Contains(stdout, config.DefaultOTLPGRPCAddr) {
		t.Errorf("output missing default otlp-grpc addr:\n%s", stdout)
	}
	if !strings.Contains(stdout, config.DefaultLogLevel) {
		t.Errorf("output missing default log level:\n%s", stdout)
	}
	if !strings.Contains(stdout, "Exporters      (none)") {
		t.Errorf("output missing exporters (none):\n%s", stdout)
	}
	if strings.Contains(stdout, "DB size") {
		t.Errorf("output should not include database state:\n%s", stdout)
	}
}

func TestInfoCommand_EnvVarsOverrideConfigFile(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.toml")
	cfgStoragePath := filepath.Join(dir, "config.duckdb")
	body := fmt.Sprintf(`
http = ":14000"
otlp_grpc = "0.0.0.0:14001"
debug = false

[storage]
path = %q
retention = "1h"
max_size = "500MB"
memory_limit = "128MB"
`, cfgStoragePath)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	isolateInfoEnv(t, cfgPath)

	envStoragePath := filepath.Join(dir, "env.duckdb")
	t.Setenv("OTELOP_HTTP", ":16000")
	t.Setenv("OTELOP_OTLP_GRPC", "0.0.0.0:16001")
	t.Setenv("OTELOP_DEBUG", "true")
	t.Setenv("OTELOP_STORAGE_PATH", envStoragePath)
	t.Setenv("OTELOP_STORAGE_RETENTION", "48h")
	t.Setenv("OTELOP_STORAGE_MAX_SIZE", "2GB")
	t.Setenv("OTELOP_STORAGE_MEMORY_LIMIT", "384MB")
	t.Setenv("OTELOP_LOG_LEVEL", "error")
	t.Setenv("OTELOP_UI_RENDER_WINDOW_MAX", "750")

	stdout, _, err := runTestApp("info")
	if err != nil {
		t.Fatalf("run info: %v", err)
	}

	for _, want := range []string{
		"http://localhost:16000",
		"0.0.0.0:16001",
		"true",
		envStoragePath,
		"48h",
		"2GB",
		"384MB",
		"error",
		"750",
	} {
		if !strings.Contains(stdout, want) {
			t.Errorf("output missing %q\noutput:\n%s", want, stdout)
		}
	}
	for _, unwanted := range []string{
		"http://localhost:14000",
		"0.0.0.0:14001",
		cfgStoragePath,
		"1h",
		"500MB",
		"128MB",
	} {
		if strings.Contains(stdout, unwanted) {
			t.Errorf("output should not show config-file value %q, env should win:\n%s", unwanted, stdout)
		}
	}
}

func TestInfoSelfTelemetry(t *testing.T) {
	for _, tc := range []struct {
		name, file, env string
		args            []string
		want            []string
	}{
		{"defaults", "", "", nil, []string{"enabled=false interval=10s runtime=true", "enabled=false sampling_ratio=1", "enabled=false level=debug"}},
		{"debug", "debug=true", "", nil, []string{"enabled=true interval=10s runtime=true", "enabled=true sampling_ratio=1", "enabled=true level=debug"}},
		{"env", "[self_telemetry.metrics]\nenabled=false\n[self_telemetry.traces]\nsampling_ratio=0", "true", nil, []string{"enabled=false interval=10s", "enabled=true sampling_ratio=0", "enabled=true level=debug"}},
		{"flag", "[self_telemetry.traces]\nenabled=false\n[self_telemetry.logs]\nenabled=false", "false", []string{"--debug"}, []string{"enabled=true interval=10s", "enabled=false sampling_ratio=1", "enabled=false level=debug"}},
		{"custom", "[self_telemetry.metrics]\nenabled=true\ninterval='250ms'\nruntime=false\n[self_telemetry.traces]\nsampling_ratio=0.1\n[self_telemetry.logs]\nlevel='warn'", "true", []string{"--debug=false"}, []string{"enabled=true interval=250ms runtime=false", "enabled=false sampling_ratio=0.1", "enabled=false level=warn"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "config.toml")
			isolateInfoEnv(t, path)
			if tc.env != "" {
				t.Setenv("OTELOP_DEBUG", tc.env)
			}
			if err := os.WriteFile(path, []byte(tc.file), 0600); err != nil {
				t.Fatal(err)
			}
			out, _, err := runTestApp(append([]string{"info"}, tc.args...)...)
			if err != nil {
				t.Fatal(err)
			}
			for _, want := range tc.want {
				if !strings.Contains(out, want) {
					t.Errorf("missing %q in %s", want, out)
				}
			}
		})
	}
}

func TestInvalidSelfTelemetry(t *testing.T) {
	for _, setting := range []string{"metrics.interval=10", "metrics.interval='10'", "metrics.interval='0s'", "metrics.interval='-1s'", "metrics.interval='bad'", "traces.sampling_ratio=-0.1", "traces.sampling_ratio=1.1", "traces.sampling_ratio=nan", "logs.level='info+1'", "logs.level='bad'"} {
		path := filepath.Join(t.TempDir(), "config.toml")
		isolateInfoEnv(t, path)
		if err := os.WriteFile(path, []byte("self_telemetry."+setting), 0600); err != nil {
			t.Fatal(err)
		}
		_, _, err := runTestApp("info")
		key, _, _ := strings.Cut(setting, "=")
		if err == nil || !strings.Contains(err.Error(), key) {
			t.Errorf("%s: %v", setting, err)
		}
	}
}

func TestSelfTelemetrySignalOverrides(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.toml")
	isolateInfoEnv(t, path)
	if err := os.WriteFile(path, []byte("debug=true\n[self_telemetry.metrics]\nenabled=true\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OTELOP_SELF_TELEMETRY_METRICS_ENABLED", "false")
	t.Setenv("OTELOP_SELF_TELEMETRY_LOGS_ENABLED", "true")
	t.Setenv("OTELOP_SELF_TELEMETRY_TRACES_SAMPLING_RATIO", "0.7")
	out, _, err := runTestApp("info", "--self-telemetry-logs-enabled=false", "--self-telemetry-traces-sampling-ratio=0")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"enabled=false interval=10s", "enabled=true sampling_ratio=0", "enabled=false level=debug"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %s", want, out)
		}
	}
}

func TestInfoSDKSampler(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.toml")
	isolateInfoEnv(t, path)
	t.Setenv("OTEL_TRACES_SAMPLER", "always_off")
	check := func(want string, args ...string) {
		t.Helper()
		out, _, err := runTestApp(append([]string{"info", "--debug"}, args...)...)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(out, "enabled=true "+want) {
			t.Errorf("missing %q in %s", want, out)
		}
	}
	check("sampler=OTEL_TRACES_SAMPLER")
	if err := os.WriteFile(path, []byte("self_telemetry.traces.sampling_ratio=1"), 0o600); err != nil {
		t.Fatal(err)
	}
	check("sampling_ratio=1")
	t.Setenv("OTELOP_SELF_TELEMETRY_TRACES_SAMPLING_RATIO", "0.25")
	check("sampling_ratio=0.25")
	check("sampling_ratio=0", "--self-telemetry-traces-sampling-ratio=0")
}
