# Configure otelop

For a one-off change, pass a flag such as `otelop start --storage-retention 2d`.
For a persistent setup, edit `$XDG_CONFIG_HOME/otelop/config.toml` (usually
`~/.config/otelop/config.toml`). Set `OTELOP_CONFIG_FILE` to use another file.

Flags override environment variables, which override the file. Run `otelop info`
to preview the settings for your next start. To check the running server,
use `otelop status` and open **Server info** in the browser.

## Keep local history within a budget

By default, otelop keeps seven days of data, trims the oldest days above 4 GB
of used storage, and sets DuckDB's memory limit to 512 MB. For a smaller local
history, add this section to the file and run `otelop restart`.

```toml
[storage]
retention = "2d"
max_size = "1GB"
memory_limit = "512MB"
```

Shorter retention and smaller size limits can delete old telemetry. Check the
last retention sweep in **Server info**. DuckDB can reuse free blocks, so the
file may remain larger than the configured limit after a sweep.

The database defaults to `$XDG_DATA_HOME/otelop/otelop.duckdb`
(`~/.local/share/otelop/otelop.duckdb`). The background server keeps its PID,
logs, and metadata in `$XDG_STATE_HOME/otelop/` (`~/.local/state/otelop/`).

## Forward a copy to another collector

Add a named exporter to your config file. Replace the URL and set `UPSTREAM_TOKEN`
in the environment that starts otelop. Omit the auth table for an unauthenticated collector.

```toml
[exporters.upstream]
url = "https://collector.example.com:4318"
protocol = "http"

[exporters.upstream.auth]
type = "bearer"
token = "${env:UPSTREAM_TOKEN}"
```

Each exporter receives all three signals, including any enabled self-telemetry.
Local storage remains active. For another destination, add a separate
`[exporters.<name>]` table. Exporters can only be defined in the file.

## Monitor write queue drops

If your app reports successful exports but data is missing, enable otelop's
own metrics and restart. With debug off, this collects only metrics.

```toml
[self_telemetry.metrics]
enabled = true
interval = "10s"
runtime = true
```

1. Open **Metrics** and search for `otelop.storage.queue.dropped`. Look for
   `queue=write` and the affected signal (`traces`, `metrics`, or `logs`).
   A full queue drops the incoming batch even when the OTLP request succeeds.
2. Compare the increase in dropped batches with the increase in
   `otelop.storage.queue.attempts` for the same signal and process. Three drops
   in 60 attempts means 5% of batches were lost. Batch sizes vary.
3. Check `otelop.storage.queue.depth` against `otelop.storage.queue.capacity`.
   A short burst can fill the queue between samples. Self-metrics can also be
   dropped, and counters reset on restart.

Ignore `queue=commit` for this calculation. It tracks missed notifications
after data has been stored.

## Choose which signals to collect

Self-telemetry is off by default. `--debug`, `debug = true`, or `OTELOP_DEBUG=true`
enables all signals unless you set a signal's `enabled` explicitly.
For example, to collect metrics and logs while excluding traces, put
`debug` at the top of the file before any table headers.

```toml
debug = true

[self_telemetry.traces]
enabled = false

[self_telemetry.logs]
level = "warn"
```

`self_telemetry.logs.level` filters exported logs. The top-level `log_level`
controls stderr and Collector logging. To sample traces, enable them and set
`sampling_ratio` between 0 and 1 in `[self_telemetry.traces]` (for example, `0.1`
for 10% of root traces).

## Manage the background server

```bash
otelop status          # check listen addresses and uptime
otelop logs -f         # follow the daemon log
otelop restart         # apply the current flags, environment, and file
otelop stop            # stop the server
```

On macOS and Linux with systemd, use `otelop startup enable` to start at login.
Check with `otelop startup status` or undo with `otelop startup disable`.

## Settings reference

Run `otelop start --help` for defaults. The `--foreground` flag (`-f`) is CLI-only.
For container health checks, see [Kubernetes health probes](kubernetes.md).

| Config key | CLI flag | Environment variable |
|---|---|---|
| `http` | `--http` | `OTELOP_HTTP` |
| `otlp_grpc` | `--otlp-grpc` | `OTELOP_OTLP_GRPC` |
| `otlp_http` | `--otlp-http` | `OTELOP_OTLP_HTTP` |
| `log_level` | `--log-level` | `OTELOP_LOG_LEVEL` |
| `debug` | `--debug` | `OTELOP_DEBUG` |
| `self_telemetry.metrics.enabled` | `--self-telemetry-metrics-enabled` | `OTELOP_SELF_TELEMETRY_METRICS_ENABLED` |
| `self_telemetry.metrics.interval` | `--self-telemetry-metrics-interval` | `OTELOP_SELF_TELEMETRY_METRICS_INTERVAL` |
| `self_telemetry.metrics.runtime` | `--self-telemetry-metrics-runtime` | `OTELOP_SELF_TELEMETRY_METRICS_RUNTIME` |
| `self_telemetry.traces.enabled` | `--self-telemetry-traces-enabled` | `OTELOP_SELF_TELEMETRY_TRACES_ENABLED` |
| `self_telemetry.traces.sampling_ratio` | `--self-telemetry-traces-sampling-ratio` | `OTELOP_SELF_TELEMETRY_TRACES_SAMPLING_RATIO` |
| `self_telemetry.logs.enabled` | `--self-telemetry-logs-enabled` | `OTELOP_SELF_TELEMETRY_LOGS_ENABLED` |
| `self_telemetry.logs.level` | `--self-telemetry-logs-level` | `OTELOP_SELF_TELEMETRY_LOGS_LEVEL` |
| `storage.path` | `--storage-path` | `OTELOP_STORAGE_PATH` |
| `storage.retention` | `--storage-retention` | `OTELOP_STORAGE_RETENTION` |
| `storage.max_size` | `--storage-max-size` | `OTELOP_STORAGE_MAX_SIZE` |
| `storage.memory_limit` | `--storage-memory-limit` | `OTELOP_STORAGE_MEMORY_LIMIT` |
| `ui.render_window_max` | `--ui-render-window-max` | `OTELOP_UI_RENDER_WINDOW_MAX` |
