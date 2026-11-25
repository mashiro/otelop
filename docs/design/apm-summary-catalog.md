# Service summary: which metrics it shows

The Summary tab builds a service's dashboard from OpenTelemetry
semantic-convention (semconv) metrics. This note fixes the criteria for what it
shows and records the decision for every metric the conventions define.
`frontend/src/lib/apm-catalog.ts` implements the decisions.

Sources, read 2026-11-26:

- semconv 1.45.0 on opentelemetry.io (HTTP, RPC, messaging, database, FaaS,
  process, runtime, .NET pages)
- GenAI conventions, which moved to
  [open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai)
  (`main`, no release tag)

## Purpose

For one service, answer "is it healthy, and if not, where?" with the golden
signals: traffic, errors and latency of the work it serves and of the work it
depends on, and saturation of what it runs on.

## Criteria

A metric is shown when all of these hold.

**I1 Scope.** It is defined on a cross-language semconv page for the
service's own work (HTTP, RPC, messaging, database, GenAI, FaaS) or on a
language runtime or process page. Out of scope:

- infrastructure: system, container, Kubernetes, OpenShift, hardware
- OTel SDK self-metrics
- framework-specific pages (ASP.NET Core, Kestrel, SignalR, and the .NET-only
  DNS and HTTP additions): one framework's internals, while the same requests
  are covered by the cross-language HTTP metrics those frameworks also emit

**I2 Role.** It fills one of these roles:

- *Inbound*: the minimal set of metrics that yields traffic, errors and latency
  for work the service receives. For most protocols that is one duration
  histogram: its count is traffic, its error attributes are errors, its buckets
  latency. Where a convention reports errors in separate counters (FaaS), those
  counters belong to the set.
- *Outbound*: the same, for calls the service makes, broken down by peer.
- *Saturation*: usage, waiting, or refusals of a resource that can run out:
  CPU, memory (physical, runtime heap, off-heap buffers), time spent in GC,
  concurrency (threads, goroutines, event-loop busy time, in-flight requests,
  executor queues, lock contention), connection pools, file descriptors and
  handles, and memory paging.

Throughput that bounds nothing (I/O bytes, completed tasks), activity counts
(GC cycles, allocations, JIT, class loading) and usage volume (tokens) fill no
role.

**I3 Aggregatable.** It stays meaningful summed or merged across series and
instances: counters, up-down counters, histograms. Per-instance gauges of
ratios, means or percentiles are out.

**I4 Not redundant.** No included metric already shows the same quantity. A
duration histogram's count is already the operation count.

**I5 One panel per resource; limits are reference lines.**

- When several metrics measure the same resource, the panel uses the first one
  the service sends, in the order the catalog lists.
- Configuration and capacity values (limits, targets, processor counts) are not
  panels of their own. They are drawn as reference lines on the usage they
  bound.

Not gates: stability and requirement level. A panel appears only when the
service sends the metric, so opt-in metrics cost nothing when absent. Every Go,
Node.js, V8, CPython, messaging, FaaS and GenAI metric is still Development;
the catalog follows the source above and is updated when names change.

### What changed after the survey

The criteria were written before reading the pages and amended for three cases
the pages revealed:

- FaaS duration has no error attributes, so I2 now counts a convention's error
  counters as part of the inbound set.
- Several pages measure the same resource (`process.cpu.time`,
  `jvm.cpu.time`, `dotnet.process.cpu.time`). The Java agent emits only
  `jvm.*`, so "use the process metric" would hide CPU for Java services. I5 now
  picks the first available source per resource.
- Limits and targets (`go.memory.gc.goal`, `jvm.memory.limit`,
  `db.client.connection.limit`) bound a usage rather than measure one. I5 now
  draws them on that usage's panel.

## Decisions

✅ shown, ↳ drawn as a reference line, ❌ not shown.

### HTTP

| Metric | Decision | Why |
|---|---|---|
| `http.server.request.duration` | ✅ Inbound | duration histogram with `error.type`, status code |
| `http.server.active_requests` | ✅ Saturation | in-flight requests (opt-in) |
| `http.server.request.body.size` | ❌ | I2: payload size bounds nothing |
| `http.server.response.body.size` | ❌ | I2 |
| `http.client.request.duration` | ✅ Outbound | by `server.address` |
| `http.client.request.body.size` | ❌ | I2 |
| `http.client.response.body.size` | ❌ | I2 |
| `http.client.open_connections` | ✅ Saturation | connection pool, by state (opt-in) |
| `http.client.connection.duration` | ❌ | I2: connection lifetime, not usage or waiting |
| `http.client.active_requests` | ✅ Saturation | in-flight outbound requests (opt-in) |

### RPC

| Metric | Decision | Why |
|---|---|---|
| `rpc.server.call.duration` | ✅ Inbound | by `rpc.method`; `error.type` |
| `rpc.client.call.duration` | ✅ Outbound | by `server.address`, `rpc.method` |

### Messaging

| Metric | Decision | Why |
|---|---|---|
| `messaging.process.duration` | ✅ Inbound | processing of delivered messages |
| `messaging.client.operation.duration` | ✅ Outbound | send/receive calls to the broker, by destination |
| `messaging.client.sent.messages` | ❌ | I4: traffic comes from the operation duration count |
| `messaging.client.consumed.messages` | ❌ | I4 (open question 2) |

### Database

| Metric | Decision | Why |
|---|---|---|
| `db.client.operation.duration` | ✅ Outbound | by `db.system.name`, `db.namespace` |
| `db.client.response.returned_rows` | ❌ | I2 |
| `db.client.connection.count` | ✅ Saturation | pool usage, by state |
| `db.client.connection.limit` | ↳ on connection count | I5 |
| `db.client.connection.idle.max` | ❌ | I5: configuration that bounds idle, not usage |
| `db.client.connection.idle.min` | ❌ | I5 |
| `db.client.connection.pending_requests` | ✅ Saturation | waiting for a connection |
| `db.client.connection.wait_time` | ✅ Saturation | waiting for a connection |
| `db.client.connection.timeouts` | ✅ Saturation | refusals: pool exhausted |
| `db.client.connection.create_time` | ❌ | I2: connection setup latency |
| `db.client.connection.use_time` | ❌ | I2: hold time, not waiting |

### GenAI

| Metric | Decision | Why |
|---|---|---|
| `gen_ai.server.request.duration` | ✅ Inbound | model servers |
| `gen_ai.invoke_agent.duration` | ✅ Inbound | agent invocations, by `gen_ai.agent.name` |
| `gen_ai.client.inference.duration` | ✅ Outbound | by `gen_ai.provider.name`, `gen_ai.request.model` |
| `gen_ai.client.embeddings.duration` | ✅ Outbound | same breakdown |
| `gen_ai.client.operation.duration` | ✅ Outbound | other GenAI operations |
| `gen_ai.retrieval.duration` | ✅ Outbound | retrieval pipelines |
| `gen_ai.execute_tool.duration` | ✅ Outbound | by `gen_ai.tool.name` |
| `gen_ai.server.time_to_first_token` | ❌ | I2: the request duration already gives latency |
| `gen_ai.server.time_per_output_token` | ❌ | I2 |
| `gen_ai.client.inference.time_to_first_chunk` | ❌ | I2 |
| `gen_ai.client.inference.time_per_output_chunk` | ❌ | I2 |
| `gen_ai.invoke_agent.inference_calls` | ❌ | I2 |
| `gen_ai.invoke_agent.tool_calls` | ❌ | I2 |
| `gen_ai.client.inference.usage.input_tokens` | ❌ | I2: usage volume (open question 1) |
| `gen_ai.client.inference.usage.output_tokens` | ❌ | I2 |
| `gen_ai.client.inference.usage.cache_read.input_tokens` | ❌ | I2 |
| `gen_ai.client.inference.usage.cache_write.input_tokens` | ❌ | I2 |
| `gen_ai.client.inference.usage.reasoning.output_tokens` | ❌ | I2 |
| `gen_ai.client.inference.operation.input_tokens` | ❌ | I2 |
| `gen_ai.client.inference.operation.output_tokens` | ❌ | I2 |
| `gen_ai.client.embeddings.operation.input_tokens` | ❌ | I2 |

### FaaS

| Metric | Decision | Why |
|---|---|---|
| `faas.invoke_duration` | ✅ Inbound | traffic and latency |
| `faas.errors` | ✅ Inbound | errors are not on the duration metric |
| `faas.timeouts` | ✅ Inbound | same |
| `faas.invocations` | ❌ | I4: successful invocations follow from duration count minus errors |
| `faas.init_duration` | ❌ | I2: cold-start latency |
| `faas.coldstarts` | ❌ | I2 |
| `faas.mem_usage` | ✅ Saturation | memory per invocation |
| `faas.cpu_usage` | ✅ Saturation | CPU per invocation |
| `faas.net_io` | ❌ | I2: I/O bounds nothing |

### Process

| Metric | Decision | Why |
|---|---|---|
| `process.cpu.time` | ✅ Saturation: CPU | first CPU source |
| `process.cpu.utilization` | ❌ | I3 |
| `process.memory.usage` | ✅ Saturation: memory | first physical-memory source |
| `process.memory.virtual` | ❌ | I5: physical memory is what runs out; one panel per resource |
| `process.memory.utilization` | ❌ | I3 |
| `process.disk.io` | ❌ | I2 |
| `process.disk.operations` | ❌ | I2 |
| `process.network.io` | ❌ | I2 |
| `process.thread.count` | ✅ Saturation: threads | last thread source |
| `process.unix.file_descriptor.count` | ✅ Saturation: descriptors | first descriptor source |
| `process.windows.handle.count` | ✅ Saturation: handles | |
| `process.context_switches` | ❌ | I2 |
| `process.paging.faults` | ✅ Saturation: paging | major faults are memory pressure |
| `process.signals_pending` | ❌ | I2 |
| `process.uptime` | ❌ | I2 |

### Go

| Metric | Decision | Why |
|---|---|---|
| `go.memory.used` | ✅ Saturation: heap | |
| `go.memory.limit` | ↳ on memory used | I5 |
| `go.memory.gc.goal` | ↳ on memory used | I5: the heap target the next GC aims for |
| `go.memory.allocated` | ❌ | I2: allocation volume (open question 3) |
| `go.memory.allocations` | ❌ | I2, I4 |
| `go.memory.gc.cycles` | ❌ | I2: activity count |
| `go.memory.gc.pause.duration` | ✅ Saturation: GC | stop-the-world time (opt-in) |
| `go.cpu.time` | ❌ | I5: CPU comes from `process.cpu.time`; the spec says to compare it only with itself |
| `go.goroutine.count` | ✅ Saturation: goroutines | |
| `go.processor.limit` | ↳ on CPU | I5: GOMAXPROCS bounds cores |
| `go.schedule.duration` | ✅ Saturation: scheduler | runnable goroutines waiting for a thread |
| `go.config.gogc` | ❌ | I5: configuration, not in usage units |

### JVM

| Metric | Decision | Why |
|---|---|---|
| `jvm.memory.used` | ✅ Saturation: heap | |
| `jvm.memory.committed` | ↳ on memory used | I5 |
| `jvm.memory.limit` | ↳ on memory used | I5 |
| `jvm.memory.used_after_last_gc` | ❌ | I5: one usage panel per resource |
| `jvm.memory.init` | ❌ | I5: configuration |
| `jvm.gc.duration` | ✅ Saturation: GC | |
| `jvm.thread.count` | ✅ Saturation: threads | first thread source |
| `jvm.class.loaded` | ❌ | I2 |
| `jvm.class.unloaded` | ❌ | I2 |
| `jvm.class.count` | ❌ | I2 |
| `jvm.cpu.time` | ✅ Saturation: CPU | second CPU source (the Java agent emits no `process.*`) |
| `jvm.cpu.count` | ↳ on CPU | I5 |
| `jvm.cpu.recent_utilization` | ❌ | I3 |
| `jvm.executor.thread.count` | ❌ | I5: threads come from `jvm.thread.count` |
| `jvm.executor.thread.core` | ❌ | I5 |
| `jvm.executor.thread.limit` | ❌ | I5 |
| `jvm.executor.queue.size` | ✅ Saturation: executor queue | tasks waiting |
| `jvm.executor.queue.capacity` | ↳ on executor queue | I5 |
| `jvm.executor.task.completed` | ❌ | I2: throughput |
| `jvm.executor.task.rejected` | ✅ Saturation: executor queue | refusals |
| `jvm.system.cpu.utilization` | ❌ | I1 (whole host), I3 |
| `jvm.system.cpu.load_1m` | ❌ | I1, I3 |
| `jvm.buffer.memory.used` | ✅ Saturation: direct buffers | off-heap memory with its own limit |
| `jvm.buffer.memory.limit` | ↳ on direct buffers | I5 |
| `jvm.buffer.count` | ❌ | I2 |
| `jvm.file_descriptor.count` | ✅ Saturation: descriptors | second descriptor source (opt-in) |
| `jvm.file_descriptor.limit` | ↳ on descriptors | I5 |

### Node.js and V8

| Metric | Decision | Why |
|---|---|---|
| `nodejs.eventloop.time` | ✅ Saturation: event loop | busy time by state; summed counters stay meaningful |
| `nodejs.eventloop.utilization` | ❌ | I3 |
| `nodejs.eventloop.delay.min`, `.max`, `.mean`, `.stddev`, `.p50`, `.p90`, `.p99` | ❌ | I3: per-instance statistics |
| `v8js.memory.heap.used` | ✅ Saturation: heap | |
| `v8js.memory.heap.space.size` | ↳ on heap | I5 |
| `v8js.memory.heap.space.available_size` | ❌ | I4: size minus used |
| `v8js.memory.heap.space.physical_size` | ↳ on heap | I5: committed size, like `jvm.memory.committed` |
| `v8js.gc.duration` | ✅ Saturation: GC | |
| `v8js.resource.active` | ❌ | I2 |

### .NET runtime

| Metric | Decision | Why |
|---|---|---|
| `dotnet.process.cpu.time` | ✅ Saturation: CPU | third CPU source |
| `dotnet.process.cpu.count` | ↳ on CPU | I5 |
| `dotnet.process.memory.working_set` | ✅ Saturation: memory | second physical-memory source |
| `dotnet.gc.last_collection.heap.size` | ✅ Saturation: heap | |
| `dotnet.gc.last_collection.memory.committed_size` | ↳ on heap | I5 |
| `dotnet.gc.last_collection.heap.fragmentation.size` | ❌ | I2 |
| `dotnet.gc.pause.time` | ✅ Saturation: GC | |
| `dotnet.gc.collections` | ❌ | I2: activity count |
| `dotnet.gc.heap.total_allocated` | ❌ | I2: allocation volume (open question 3) |
| `dotnet.jit.compiled_il.size`, `.compiled_methods`, `.compilation.time` | ❌ | I2 |
| `dotnet.thread_pool.thread.count` | ✅ Saturation: threads | second thread source |
| `dotnet.thread_pool.queue.length` | ✅ Saturation: thread pool queue | work waiting |
| `dotnet.thread_pool.work_item.count` | ❌ | I2: throughput |
| `dotnet.monitor.lock_contentions` | ✅ Saturation: locks | contention |
| `dotnet.timer.count` | ❌ | I2 |
| `dotnet.assembly.count` | ❌ | I2 |
| `dotnet.exceptions` | ❌ | I2: not tied to a request; request errors come from Inbound |

### CPython

| Metric | Decision | Why |
|---|---|---|
| `cpython.gc.collections` | ❌ | I2: activity count |
| `cpython.gc.collected_objects` | ❌ | I2 |
| `cpython.gc.uncollectable_objects` | ❌ | I2 |

Python services get CPU and memory from `process.*` only.

## Resource source order (I5)

| Resource | Sources, first available wins |
|---|---|
| CPU | `process.cpu.time`, `jvm.cpu.time`, `dotnet.process.cpu.time` |
| Physical memory | `process.memory.usage`, `dotnet.process.memory.working_set` |
| Threads | `jvm.thread.count`, `dotnet.thread_pool.thread.count`, `process.thread.count` |
| File descriptors | `process.unix.file_descriptor.count`, `jvm.file_descriptor.count` |

## Open questions

1. **GenAI token usage.** Tokens are cost and volume, not health, so I2
   excludes them. Showing them needs a "Usage" role.
2. **Message counts.** A batch receive is one operation carrying many
   messages, so the operation count understates message traffic.
   `messaging.client.consumed.messages` would show the real volume.
3. **Allocation rate** (`go.memory.allocated`,
   `dotnet.gc.heap.total_allocated`). It drives GC cost but is not a cost
   itself. The GC panels show the cost only when the opt-in pause metrics are
   sent, so Go services often have no GC panel by default.
