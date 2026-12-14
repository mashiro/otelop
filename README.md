<div align="center">

<img src="frontend/public/favicon.svg" width="80" height="80" alt="otelop" />

# otelop

An OpenTelemetry viewer for traces, metrics, and logs — built for tuning apps with AI coding agents.
Single binary, persistent storage, browser UI, and a GraphQL API your agent can query.

[![Release](https://img.shields.io/github/v/release/mashiro/otelop?color=14b8a6)](https://github.com/mashiro/otelop/releases)
[![Go](https://img.shields.io/badge/go-1.27-00ADD8?logo=go&logoColor=white)](go.mod)
[![React](https://img.shields.io/badge/react-19-61DAFB?logo=react&logoColor=white)](frontend/package.json)
[![License](https://img.shields.io/badge/license-MIT-black)](LICENSE)

</div>

---

`otelop` receives OTLP data and stores it locally in DuckDB. Watch traces, metrics, and logs live in your browser, or [ask an AI coding agent](#with-ai-coding-agents) to compare runs using the same stored data. No external database or Docker setup is required.

[Quick start](#quick-start) · [Search and filters](docs/search.md) · [Configuration](docs/configuration.md) · [Kubernetes probes](docs/kubernetes.md) · [Development](docs/development.md)

<div align="center">

![otelop trace view](docs/images/trace.png)

| Metrics | Logs |
|---|---|
| ![otelop metric view](docs/images/metrics.png) | ![otelop log view](docs/images/logs.png) |

</div>

## Features

- Receive OTLP over gRPC or HTTP and optionally forward a copy to upstream collectors.
- Keep history across restarts with time and size limits.
- Explore trace waterfalls, jump to related logs, and break down metrics by attribute.
- Share a filtered view by copying its URL, or query the same data through GraphQL.

## Install

With mise:

```bash
mise use -g github:mashiro/otelop
```

Prebuilt binaries for macOS and Linux are available from
[GitHub Releases](https://github.com/mashiro/otelop/releases/latest).

With Docker:

```bash
docker run --rm \
  -p 4317:4317 -p 4318:4318 -p 4319:4319 \
  -v otelop-data:/data \
  ghcr.io/mashiro/otelop:latest
```

The named volume keeps the DuckDB database when the container is replaced or
removed. Delete the `otelop-data` volume explicitly when you want to discard
the stored telemetry.

## Quick start

Start the binary if you aren’t already running the Docker container.

```bash
otelop start
```

This detaches into the background so your terminal stays free. Use `otelop status` to see what it is listening on and `otelop stop` to shut it down. Pass `--foreground` (or `-f`) if you want logs in the current terminal.

Point your instrumented app at the gRPC receiver:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317 \
OTEL_EXPORTER_OTLP_PROTOCOL=grpc \
your-app
```

For OTLP over HTTP/protobuf, use port `4318` instead:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 \
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf \
your-app
```

Open <http://localhost:4319> to see your telemetry. In Traces, try `duration_ms:>=500`
to find slow spans, then open **Logs** on a trace to see related events.
See [Search and filters](docs/search.md) for more examples.

### With AI coding agents

Ask your agent to find a slow span, make a change, and compare the next run with the previous one.
Install the [`otelop-inspect` skill](skills/otelop-inspect/SKILL.md) or point your agent to the guides bundled with your installed version:

```bash
otelop docs list --json
otelop docs show investigate-telemetry
otelop docs show configuration
otelop docs show troubleshooting
```

## Endpoints

| Port | Purpose |
|---|---|
| `4319` | Web UI + GraphQL |
| `4317` | OTLP gRPC receiver |
| `4318` | OTLP HTTP receiver |

Both OTLP receivers listen on all interfaces by default. The GraphQL endpoint is available at `http://localhost:4319/graphql`.

The Web UI/GraphQL endpoint has no authentication, so it binds to
`127.0.0.1` by default — set `--http 0.0.0.0:4319` (or an env/config
equivalent) to opt in to exposing it on the LAN. The published Docker image
binds `0.0.0.0:4319` inside the container by default, since Docker's own
`-p` publishing is itself an explicit opt-in.

When the Web UI binds to a loopback address, `/graphql` and `/ws` reject
non-local `Host` headers to guard against DNS rebinding. An explicit
non-loopback bind accepts any `Host`; use a reverse proxy, load balancer, or
network policy to control access on the network path.

## Configuration

The [configuration guide](docs/configuration.md) covers storage limits, forwarding, and startup options.
Self-telemetry is off by default. `--debug` enables all three signals unless you explicitly set
`enabled` for an individual signal.

**A successful OTLP response does not guarantee local storage.** When the write queue is full,
otelop drops the incoming batch. See [Monitor write queue drops](docs/configuration.md#monitor-write-queue-drops).

For Kubernetes, see the [startup, liveness, and readiness probe example](docs/kubernetes.md).

## License

MIT
