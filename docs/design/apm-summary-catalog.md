# Service summary: which metrics it includes

The Summary tab shows, at a glance, what to look at first for one service. It
is not meant to cover every semantic-convention (semconv) metric; everything it
leaves out stays one click away in the Metrics tab.

This note decides which metrics the Summary includes and what each one stands
for. How they are laid out is a separate design decision.

Source: semconv **v1.45.0** (`open-telemetry/semantic-conventions`), read
2026-11-26.

## Decisions

All rules below are owner decisions.

- The Summary is derived from semconv metrics.
- It answers three questions at a glance:
  1. Is the service receiving many requests, are they failing, are they slow?
  2. Are the systems it calls failing or slow?
  3. Is a resource it runs on close to running out?
- Each question gets the metric that answers it most directly. A metric that
  answers no question directly is left to the Metrics tab.
- CPU, runtime memory and the database connection pool include their limit
  metrics. GC time is left out: it is time lost to collection, not a resource
  running out.
- Niche additions are left out: GenAI, FaaS, DNS, single-framework pages
  (ASP.NET Core, Kestrel, SignalR), system-specific pages (Cosmos DB, gRPC,
  Dubbo), and container and Kubernetes limits.
- A duration metric that semconv renamed is read under its earlier name when
  the service does not report the current one (decided 2026-12-01). See
  "Renamed metrics".
- Messaging message counts are left out; GC pressure (allocated bytes) is in.
- Go shows both the goroutine count and the scheduling delay: the count is
  what most Go services report, the delay is the closer saturation signal.

## Metrics

### Requests the service receives

One duration histogram gives all three answers: its count is the traffic, its
`error.type` gives the errors, and its buckets give the latency. `error.type`
is the error signal on every listed histogram; a raw status code is not,
because which codes count as errors differs by protocol and side (an HTTP 4xx
is an error for a client but not for a server).

| Metric | Answers |
|---|---|
| `http.server.request.duration` | HTTP requests |
| `rpc.server.call.duration` | RPC calls |
| `messaging.process.duration` | process operations (one may handle several messages) |

### Systems the service calls

The same reading of a duration histogram, per called system.

| Metric | Answers |
|---|---|
| `http.client.request.duration` | outgoing HTTP requests |
| `rpc.client.call.duration` | outgoing RPC calls |
| `db.client.operation.duration` | database operations |
| `messaging.client.operation.duration` | calls to the message broker (not message counts) |

### Resources

| Resource | Metric | Measured as |
|---|---|---|
| CPU | `process.cpu.time` | `cpu.mode` `user` and `system`. Without it, `jvm.cpu.time` or `dotnet.process.cpu.time` |
| | with `go.processor.limit`, `jvm.cpu.count` or `dotnet.process.cpu.count` | the runtime's CPU limit, compared with CPU seconds per second |
| Process memory | `process.memory.usage` | Without it, `dotnet.process.memory.working_set` |
| Runtime memory | `go.memory.used` with `go.memory.limit` | the limit is absent when no limit is set |
| | `jvm.memory.used` with `jvm.memory.limit` | `jvm.memory.type` `heap` |
| | `v8js.memory.heap.used` | |
| | `dotnet.gc.last_collection.heap.size` | as of the last collection |
| GC pressure | `go.memory.allocated`, `dotnet.gc.heap.total_allocated` | allocated bytes |
| Concurrency | `go.goroutine.count` | goroutines alive; semconv defines no limit for them |
| | `go.schedule.duration` | time runnable goroutines wait to run |
| | `jvm.thread.count` | platform threads; semconv defines no limit for them |
| | `nodejs.eventloop.time` | `nodejs.eventloop.state` `active` |
| | `dotnet.thread_pool.queue.length` | work items waiting for a thread-pool thread |
| Database connection pool | `db.client.connection.count` with `db.client.connection.limit` | `db.client.connection.state` `used` against the limit |

Each row is shown only when the service sends the metric.

## Renamed metrics

Released instrumentation still sends some duration metrics under the name they
had before semconv renamed them. A section falls back to that name only when
the service does not report the current one, so a service that sends both is
never counted twice.

| Section | Current | Earlier name | Last defined in |
| --- | --- | --- | --- |
| Inbound HTTP | `http.server.request.duration` | `http.server.duration` | v1.21.0 |
| Dependency HTTP | `http.client.request.duration` | `http.client.duration` | v1.21.0 |
| Inbound RPC | `rpc.server.call.duration` | `rpc.server.duration` | v1.38.0 |
| Dependency RPC | `rpc.client.call.duration` | `rpc.client.duration` | v1.38.0 |

How an earlier name is read:

- **Unit.** The metric's declared unit decides the conversion to seconds, not
  its name: `http.server.duration` was milliseconds in v1.20.0 and seconds in
  v1.21.0. One conversion applies to the whole metric, so a service that
  sends the same earlier name in both units within one window gets latency
  figures that mix them.
- **Breakdown.** By the attributes of that version, shown the way the current
  metric names them: `http.method` or `http.request.method`; `rpc.service` and
  `rpc.method` joined as `service/method`; `net.peer.name` or `server.address`.
- **Errors.** These metrics have no `error.type`, so the status code decides,
  by the rule semconv gives for span status:
  - HTTP server: 5xx. HTTP client: 4xx and 5xx.
  - gRPC server: UNKNOWN, DEADLINE_EXCEEDED, UNIMPLEMENTED, INTERNAL,
    UNAVAILABLE, DATA_LOSS. gRPC client: every code except OK.
  - A request recorded without a status code is not counted as an error. This
    undercounts client calls that got no response, and RPC systems other than
    gRPC, which carry no `rpc.grpc.status_code`.

Left out: metrics that were never semconv names, such as the `db.sql.*`
connection metrics some database libraries send.

## Layout decisions

Owner decisions, 2026-11-26.

- A limit is stated beside the latest usage ("of 8 cores"). It is also drawn
  as a dashed line on the usage chart once the peak usage in the window
  reaches half of it; a limit further away would stretch the axis until the
  usage lies flat along its floor (decided 2026-12-01).
- The database connection pool sits in the Database dependency section, next
  to the database operations it slows down.
- `go.schedule.duration` is drawn as its p95, the default percentile of the
  breakdown tables.

## Services list

Owner decision, 2026-12-01.

- A service's row shows the requests, errors and p95 of one inbound metric:
  the one that received the most requests in the window. This is how Datadog
  picks a service's primary operation.
- Inbound metrics are not added together. One request can be recorded by two
  of them (an HTTP request carrying an RPC call), and percentiles of different
  histograms cannot be merged.
