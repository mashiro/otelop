# Service summary: which metrics it includes

The Summary tab builds a service's dashboard from OpenTelemetry
semantic-convention (semconv) metrics. This note decides **which metrics the
Summary includes** and what quantity each one stands for. How included metrics
are laid out (which share a panel, which are drawn as lines on another's
chart, which source wins when two measure the same thing) is a separate design
decision and is not made here; overlaps it will have to resolve are listed at
the end.

Source: semconv **v1.45.0**, raw markdown at that tag
(`open-telemetry/semantic-conventions`), read 2026-11-26. Every metric on
every in-scope page has a row below.

## Status of each rule

- **Owner decision**: decided by the project owner.
- **Proposal**: written by the implementer, not yet approved. Proposals
  become decisions only when the owner accepts them.

| Rule | Status |
|---|---|
| The Summary is derived from semconv metrics | Owner decision |
| GenAI metrics are not included | Owner decision |
| Messaging message counts are not included | Owner decision |
| Allocation volume (GC pressure) is included | Owner decision |
| Purpose, C1–C4, measurement filters | Proposal |

## Purpose (proposal)

For one service, using only the telemetry that service emits (what is visible
from inside its process), show:

- the count, errors and duration of the operations it **receives**
- the count, errors and duration of the operations it **performs** against
  other systems
- the **saturation** of the resources it uses

## Criteria (proposal)

A metric is included when it meets C1, C2 and C3, and is not excluded by C4.
Owner decisions override these criteria.

**C1 Scope.** The metric is on one of these pages of semconv v1.45.0:

- cross-language pages for the service's operations: HTTP, RPC, messaging,
  database, FaaS, DNS
- the process page and the language-runtime pages: Go, JVM, Node.js, V8, .NET
  runtime, CPython

Metrics on those pages that measure the whole host rather than the process are
out. Pages out of scope, with the reason:

| Pages | Reason |
|---|---|
| system, container, Kubernetes, OpenShift, hardware, NFS | Describe the host or platform, not the process (see open question 2) |
| CI/CD | Describe pipelines, not a running service |
| OTel SDK self-metrics | Describe the telemetry pipeline, not the service |
| ASP.NET Core, Kestrel, SignalR, .NET HTTP and .NET DNS additions | Single-framework pages (see open question 5) |
| system-specific refinements (Cosmos DB, gRPC, Dubbo, …) | Refine metrics already covered by the cross-language pages (see open question 6) |
| GenAI (`open-telemetry/semantic-conventions-genai`) | Owner decision: the conventions moved out of semconv; the separate repository's first release, v0.1.0, is from 2026-11-21 and every metric is Development |

**C2 Role.** The metric measures one of the following.

- *Operations, received or performed*: the count, the errors or the duration
  of operations. For most operation kinds one duration histogram carries all
  three (its count, its `error.type`, its buckets).
- *Saturation* of a resource from this closed list:
  - CPU
  - memory: process physical memory, runtime-managed memory, JVM direct buffers
  - garbage collection
  - pools of concurrency: threads, thread pools and executors, goroutines, the
    Node.js event loop, in-flight requests
  - connection pools
  - file descriptors and handles

  For those resources, only these kinds of measure count:
  - *usage*: how much is in use now
  - *cap*: a configured or derived maximum that usage cannot exceed without the
    runtime failing, throttling or collecting. A committed, reserved or
    pre-allocated size is not a cap: it grows with usage.
  - *waiting*: time spent waiting for the resource, or work queued for it
  - *refusals*: timeouts or rejections because the resource was exhausted
  - *forced waits*: counts of events that each stall work on the resource
    (lock contention, major page faults, involuntary context switches)
  - for garbage collection only: the time it takes, and the allocation volume
    that drives it (owner decision)

  Counts of normal-operation events (GC cycles, JIT compilations, class
  loading, completed tasks) and throughput (bytes transferred) measure none of
  these.

**C3 Aggregatable.** After the attribute filter in the "Measured as" column,
the values stay meaningful when combined across series and instances: counters
summed, up-down counters summed, histograms merged. Gauges of per-instance
ratios, means or percentiles are out (see open question 4).

**C4 Not derivable.** A metric that equals arithmetic on included metrics is
out.

## Decisions

✅ included, ❌ not included. "Owner" marks an owner decision; everything else
follows the proposed criteria.

### HTTP

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `http.server.request.duration` | ✅ | C2 operations received | |
| `http.server.active_requests` | ✅ | C2 in-flight usage | |
| `http.server.request.body.size` | ❌ | C2: payload size measures no listed resource | |
| `http.server.response.body.size` | ❌ | C2 | |
| `http.client.request.duration` | ✅ | C2 operations performed | |
| `http.client.request.body.size` | ❌ | C2 | |
| `http.client.response.body.size` | ❌ | C2 | |
| `http.client.open_connections` | ✅ | C2 connection-pool usage | by `http.connection.state` |
| `http.client.connection.duration` | ❌ | C2: connection lifetime is none of usage, cap, waiting, refusal | |
| `http.client.active_requests` | ✅ | C2 in-flight usage | |

### RPC

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `rpc.server.call.duration` | ✅ | C2 operations received | |
| `rpc.client.call.duration` | ✅ | C2 operations performed | |

### Messaging

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `messaging.process.duration` | ✅ | C2 operations received | |
| `messaging.client.operation.duration` | ✅ | C2 operations performed: calls to the broker | send and receive operations; settle/ack/create are other calls. A receive may carry a batch or no message, so this counts broker calls, not messages |
| `messaging.client.sent.messages` | ❌ | Owner | |
| `messaging.client.consumed.messages` | ❌ | Owner | |

### Database

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `db.client.operation.duration` | ✅ | C2 operations performed | |
| `db.client.response.returned_rows` | ❌ | C2 | |
| `db.client.connection.count` | ✅ | C2 connection-pool usage | by `db.client.connection.state` |
| `db.client.connection.limit` | ✅ | C2 cap of the pool | |
| `db.client.connection.idle.max` | ✅ | C2 cap of idle connections | caps `count` where state is `idle` |
| `db.client.connection.idle.min` | ❌ | C2: a floor, not a cap | |
| `db.client.connection.pending_requests` | ✅ | C2 waiting | |
| `db.client.connection.wait_time` | ✅ | C2 waiting | |
| `db.client.connection.timeouts` | ✅ | C2 refusals | |
| `db.client.connection.create_time` | ❌ | C2: connection setup time is not waiting for the pool | |
| `db.client.connection.use_time` | ❌ | C4: hold time is the usage `count` already shows | |

### DNS

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `dns.lookup.duration` | ✅ | C2 operations performed | |

### FaaS

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `faas.invoke_duration` | ✅ | C2 operations received: duration | carries no error attributes |
| `faas.invocations` | ✅ | C2 operations received: count | successful invocations only |
| `faas.errors` | ✅ | C2 operations received: errors | |
| `faas.timeouts` | ✅ | C2 operations received: errors | |
| `faas.init_duration` | ❌ | C2: initialization, not an operation or a resource | |
| `faas.coldstarts` | ❌ | C2: normal-operation event | |
| `faas.mem_usage` | ✅ | C2 memory usage | maximum per invocation |
| `faas.cpu_usage` | ✅ | C2 CPU usage | per invocation |
| `faas.net_io` | ❌ | C2: throughput | |

### Process

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `process.cpu.time` | ✅ | C2 CPU usage | `cpu.mode` `user` and `system` |
| `process.cpu.utilization` | ❌ | C3 | |
| `process.memory.usage` | ✅ | C2 physical-memory usage | |
| `process.memory.virtual` | ❌ | C2: committed virtual size is not usage of physical memory, nor a cap | |
| `process.memory.utilization` | ❌ | C3 | |
| `process.disk.io` | ❌ | C2: throughput | |
| `process.disk.operations` | ❌ | C2: throughput | |
| `process.network.io` | ❌ | C2: throughput | |
| `process.thread.count` | ✅ | C2 thread usage | |
| `process.unix.file_descriptor.count` | ✅ | C2 descriptor usage | |
| `process.windows.handle.count` | ✅ | C2 handle usage | |
| `process.context_switches` | ✅ | C2 forced waits | `process.context_switch.type` `involuntary` only |
| `process.paging.faults` | ✅ | C2 forced waits | `system.paging.fault.type` `major` only; without that attribute the value mixes major and minor and is not used |
| `process.signals_pending` | ❌ | C2 | |
| `process.uptime` | ❌ | C2 | |

### Go

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `go.memory.used` | ✅ | C2 runtime-memory usage | total Go runtime memory, not heap only |
| `go.memory.limit` | ✅ | C2 cap of `go.memory.used` | present only when GOMEMLIMIT is set |
| `go.memory.allocated` | ✅ | Owner: GC pressure | |
| `go.memory.allocations` | ❌ | C2: GC is paced by allocated bytes, not object count | |
| `go.memory.gc.goal` | ❌ | C2: it targets the heap, and no included metric measures the heap alone | |
| `go.memory.gc.cycles` | ❌ | C2: normal-operation event | |
| `go.memory.gc.pause.duration` | ✅ | C2 GC time | stop-the-world pauses |
| `go.cpu.time` | ✅ | C2 CPU usage | `go.cpu.state` other than `idle`; the spec allows comparing it only with itself |
| `go.goroutine.count` | ✅ | C2 goroutine usage | |
| `go.processor.limit` | ✅ | C2 cap of CPU | threads running Go code at once |
| `go.schedule.duration` | ✅ | C2 waiting | runnable goroutines waiting to run |
| `go.config.gogc` | ❌ | C2: a percentage setting, not a cap in usage units | |

### JVM

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `jvm.memory.used` | ✅ | C2 runtime-memory usage | by `jvm.memory.type`; heap and non-heap are not summed |
| `jvm.memory.limit` | ✅ | C2 cap of `jvm.memory.used` | per pool; pools without a maximum report none |
| `jvm.memory.committed` | ❌ | C2: committed size | |
| `jvm.memory.used_after_last_gc` | ✅ | C2 runtime-memory usage | live memory after collection |
| `jvm.memory.init` | ❌ | C2: initial request, not a cap | |
| `jvm.gc.duration` | ✅ | C2 GC time | duration of collection actions, which is not pause time for concurrent collectors |
| `jvm.thread.count` | ✅ | C2 thread usage | platform threads |
| `jvm.class.loaded` | ❌ | C2: normal-operation event | |
| `jvm.class.unloaded` | ❌ | C2: normal-operation event | |
| `jvm.class.count` | ❌ | C2 | |
| `jvm.cpu.time` | ✅ | C2 CPU usage | |
| `jvm.cpu.count` | ✅ | C2 cap of CPU | |
| `jvm.cpu.recent_utilization` | ❌ | C3 | |
| `jvm.executor.thread.count` | ✅ | C2 executor usage | |
| `jvm.executor.thread.limit` | ✅ | C2 cap of executor threads | only when finite |
| `jvm.executor.thread.core` | ❌ | C2: a floor-like setting, not a cap | |
| `jvm.executor.queue.size` | ✅ | C2 waiting | |
| `jvm.executor.queue.capacity` | ✅ | C2 cap of the queue | only when finite |
| `jvm.executor.task.completed` | ❌ | C2: normal-operation event | |
| `jvm.executor.task.rejected` | ✅ | C2 refusals | |
| `jvm.system.cpu.utilization` | ❌ | C1: whole host | |
| `jvm.system.cpu.load_1m` | ❌ | C1: whole host | |
| `jvm.buffer.memory.used` | ✅ | C2 direct-buffer usage | |
| `jvm.buffer.memory.limit` | ❌ | C4: it is the buffers' total capacity, about equal to used, not MaxDirectMemorySize | |
| `jvm.buffer.count` | ❌ | C2 | |
| `jvm.file_descriptor.count` | ✅ | C2 descriptor usage | |
| `jvm.file_descriptor.limit` | ✅ | C2 cap of descriptors | |

### Node.js and V8

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `nodejs.eventloop.time` | ✅ | C2 event-loop usage | `nodejs.eventloop.state` `active` |
| `nodejs.eventloop.utilization` | ❌ | C3 | |
| `nodejs.eventloop.delay.min`, `.max`, `.mean`, `.stddev`, `.p50`, `.p90`, `.p99` | ❌ | C3 (open question 4) | |
| `v8js.memory.heap.used` | ✅ | C2 runtime-memory usage | |
| `v8js.memory.heap.space.size` | ❌ | C2: committed size | |
| `v8js.memory.heap.space.physical_size` | ❌ | C2: committed physical size | |
| `v8js.memory.heap.space.available_size` | ❌ | C2: remaining room inside committed space, not a cap | |
| `v8js.gc.duration` | ✅ | C2 GC time | includes incremental and weak-callback work |
| `v8js.resource.active` | ❌ | C2 | |

### .NET runtime

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `dotnet.process.cpu.time` | ✅ | C2 CPU usage | `cpu.mode` `user` and `system` |
| `dotnet.process.cpu.count` | ✅ | C2 cap of CPU | |
| `dotnet.process.memory.working_set` | ✅ | C2 physical-memory usage | |
| `dotnet.gc.last_collection.heap.size` | ✅ | C2 runtime-memory usage | as of the last collection, fragmentation included |
| `dotnet.gc.last_collection.heap.fragmentation.size` | ❌ | C4: part of `heap.size` | |
| `dotnet.gc.last_collection.memory.committed_size` | ❌ | C2: committed size | |
| `dotnet.gc.pause.time` | ✅ | C2 GC time | |
| `dotnet.gc.heap.total_allocated` | ✅ | Owner: GC pressure | |
| `dotnet.gc.collections` | ❌ | C2: normal-operation event | |
| `dotnet.jit.compiled_il.size`, `.compiled_methods`, `.compilation.time` | ❌ | C2: normal-operation events | |
| `dotnet.thread_pool.thread.count` | ✅ | C2 thread-pool usage | |
| `dotnet.thread_pool.queue.length` | ✅ | C2 waiting | |
| `dotnet.thread_pool.work_item.count` | ❌ | C2: normal-operation event | |
| `dotnet.monitor.lock_contentions` | ✅ | C2 forced waits | |
| `dotnet.timer.count` | ❌ | C2 | |
| `dotnet.assembly.count` | ❌ | C2 | |
| `dotnet.exceptions` | ❌ | C2: exceptions are not operations; operation errors come from the operation metrics | |

### CPython

| Metric | Decision | Basis | Measured as |
|---|---|---|---|
| `cpython.gc.collections` | ❌ | C2: normal-operation event | |
| `cpython.gc.collected_objects` | ❌ | C2 | |
| `cpython.gc.uncollectable_objects` | ❌ | C2 | |

## Overlaps for the layout design

These included metrics measure the same or a comparable quantity. The layout
design must decide how each set is shown; this note does not.

- CPU usage: `process.cpu.time`, `jvm.cpu.time`, `dotnet.process.cpu.time`,
  `go.cpu.time` (Go's figure is an estimate that the spec allows comparing only
  with itself)
- physical memory: `process.memory.usage`, `dotnet.process.memory.working_set`
- threads: `process.thread.count`, `jvm.thread.count` (pools are separate:
  `jvm.executor.thread.count`, `dotnet.thread_pool.thread.count`)
- file descriptors: `process.unix.file_descriptor.count`,
  `jvm.file_descriptor.count`
- GC time measures different things: pauses (Go, .NET) versus collection
  actions (JVM, V8)
- caps and the usage they cap: every "cap of …" row above

## Open questions

1. **GenAI.** The owner left it out because its specification is not settled.
   The earlier note said the GenAI repository had no release; that was wrong:
   v0.1.0 was published 2026-11-21. Is the decision unchanged?
2. **Container limits.** The Purpose limits the Summary to what the process
   itself reports, so cgroup limits (what actually runs out in a container) are
   out. Should container metrics be in scope?
3. **Deprecated names.** Many instrumentations still emit the previous
   conventions by default (for example `rpc.server.duration`,
   `db.client.connections.*`, `messaging.publish.duration`). Should the Summary
   map deprecated names to the current ones, or show only current names?
4. **Node.js event-loop delay.** The delay gauges cannot be summed, but their
   maximum across instances is meaningful. Should the Summary allow a
   maximum, or leave event-loop delay out?
5. **.NET framework pages.** Excluding them drops saturation that no
   cross-language page covers: Kestrel queued and rejected connections,
   ASP.NET Core rate-limit queues and `http.client.request.time_in_queue`.
   Keep them out?
6. **System-specific pages.** They are excluded wholesale, but some add
   metrics or rules: Cosmos DB adds request-charge metrics, and gRPC treats
   every status other than `OK` as an error. Keep them out, or include those
   additions?
