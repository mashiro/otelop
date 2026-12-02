---
description: Investigate traces, metrics, and logs stored by otelop through its GraphQL API. Use when debugging an instrumented application, correlating signals, or querying exact telemetry values.
---
# Investigate telemetry

otelop exposes retained traces, metrics, and logs through an introspectable
GraphQL API. Use this workflow:

1. Discover the running instance with `otelop status`, or use the URL of a
   hosted instance.
2. Choose a narrow time window and, when useful, a text search.
3. Use a list query to find relevant signals.
4. Fetch detail only for the selected trace or metric.
5. Follow pagination when the answer must be exhaustive.

## Connect to the API

The GraphQL endpoint is the otelop base URL followed by `/graphql`:

- For an instance on this machine, read the Web UI address from
  `otelop status`; do not assume the default `http://localhost:4319`.
- `otelop status` only reports instances started on this machine. For an
  instance hosted elsewhere, use the URL it is served from, and ask the user if
  it is unknown.

Set `base` to that URL. The `${base%/}` expansion drops a trailing slash so the
request path stays `/graphql`:

```sh
base=http://localhost:4319  # replace with the address for your instance
curl -sS -X POST "${base%/}/graphql" \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ status { version uptimeMs dbSizeBytes } }"}'
```

Top-level queries are:

- `status` and `config` for runtime, ingestion counts, and storage pressure.
- `services(from:, to:)` for every retained, non-empty `service.name`, with its
  `sdkLanguage`, `lastSeen`, and trace, log, and metric counts inside the
  window. Each count equals what the matching list returns for
  `service_name:"<name>"` over the same window.
- `serviceMap(from:, to:, service:)` for which service calls which, with call
  counts, errors, and latency derived from spans.
- `traces(...)` and `trace(traceId:)` for traces and spans.
- `metrics(...)` and `metricPoints(...)` for metric summaries and history.
- `metricAggregate(...)` and `metricDistributionStats(...)` for grouped metric
  series and histogram statistics.
- `logs(...)` for log records and trace/span correlation.

Request only the fields needed. In particular, do not request
`Metric.dataPoints` for every item on a large metrics page.

## Set the time window

`Time` values are RFC3339 strings. `from` is inclusive and `to` is exclusive:

```json
{
  "from": "2026-08-02T06:07:00Z",
  "to": "2026-08-02T06:12:00Z"
}
```

`2026-08-02T15:07:00+09:00` and `2026-08-02T06:07:00Z` represent the same
instant. `otelop status` displays `Started` in the machine's local timezone,
while stored telemetry timestamps returned by GraphQL use UTC with `Z`.
Convert the instant rather than copying its clock fields.

Time-window membership differs by signal:

- A trace is selected by its `startTime`, the earliest retained span start.
- A log is selected by its record timestamp.
- A metric group is selected when any attribute series overlaps the window.

## Search and filter

`search` performs a case-insensitive literal substring match. `%` and `_` are
ordinary characters, not wildcards.

| Query | Fields searched |
| --- | --- |
| `traces` | trace ID, every retained span name, span status code, resource service name |
| `metrics` | metric name, service name, metric type, description |
| `logs` | body, resource service name, severity text, trace ID |

There are no dedicated service, trace-error, or log-severity arguments.
Searching traces for `error` can match an `Error` span status, but it is not an
exact `hasError` filter. A service-name search may also match another searched
field. Use a narrow time window and `search` to reduce the result, then apply
exact filtering client-side when necessary.

The browser UI opens on the Services page (`/`). Each service has a Summary
(`/summary`) built from the OpenTelemetry semantic-convention metrics it reports,
plus Traces, Logs, and Metrics lists scoped to it. These URLs need `service=`;
without it they redirect to `/`. Detail URLs such as `/traces/<traceId>` open
without it. Repeated `scope=resource.<key>:<value>` parameters add resource
conditions shared by every tab, for example
`/summary?service=api&scope=resource.deployment.environment.name:prod`.

## Investigate traces

Scan summaries first:

```graphql
query($from: Time!, $to: Time!, $search: String) {
  traces(limit: 100, from: $from, to: $to, search: $search) {
    hasNextPage
    endCursor
    items {
      traceId startTime serviceName durationMs hasError spanCount
      rootSpan { name }
    }
  }
}
```

Then fetch only the selected trace:

```graphql
query($id: ID!) {
  trace(traceId: $id) {
    traceId startTime durationMs hasError
    spans {
      spanId parentSpanId name kind startTime durationMs
      statusCode statusMessage attributes
    }
    logs { timestamp severityNumber severityText body attributes }
  }
}
```

## Map calls between services

`serviceMap` aggregates the spans of every trace that starts in the window
into one edge per caller, target and `async`. Start here to see what a
service depends on, or which caller is failing or slow, before reading
individual traces:

```graphql
query($from: Time!, $to: Time!, $service: String) {
  serviceMap(from: $from, to: $to, service: $service) {
    source
    target { kind name attributes }
    async calls errors p50Ms p95Ms p99Ms
    operationCount
    operations(first: 10) { name spanService spanKind calls errors p95Ms traceSearch }
  }
}
```

Edges are ordered most-called first and are never truncated. `service` keeps
only the edges that `service.name` makes or receives; omit it for the whole
map. `operations` returns the most-called span names of an edge, up to
`first` (1 through 100); compare its length with `operationCount` before
describing the list as complete.

An edge counts calls of three kinds:

| Call | `target.kind` | Figures are read from |
| --- | --- | --- |
| A span whose parent belongs to another service | `SERVICE` | The caller's span when its kind is `Client` or `Producer`, otherwise the callee's span |
| A span that links to a span of another service; `async` is true | `SERVICE` | The linking span. Several links from one span to one service are one call |
| A `Client` or `Producer` span with no child span in another service and no span of another service linking to it | `DATABASE`, `MESSAGING`, or `ADDRESS` | That span |

`errors` counts read spans whose `statusCode` is `Error`, and the percentiles
are of their duration in milliseconds. `spanService` and `spanKind` on an
operation say which side was read.

A target that sends no spans is named by the calling span's attributes,
returned in `target.attributes`: `db.system.name` with `db.namespace`,
otherwise `messaging.system.name` with `messaging.destination.name`, otherwise
`server.address`. A calling span with none of them is not counted. Neither is
one whose child span is itself a call, such as an RPC span around the HTTP
request that carries it: the child is the call. A span that names a database
or messaging system stays the call when its child, in the same service, names
only an address. A call a service makes to itself, answered by a `Server` or
`Consumer` span of the same service, is not an edge.

A caller's span that is read counts once per called service, however many
spans of that service have it as their parent (one message, several
consumers).

Read the map with these limits in mind:

- A call to a system that sends no spans is counted once its span was stored
  30 seconds ago. Until then the callee's spans may still be on their way,
  and the call is on no edge.
- A callee whose spans were not received by then looks like a system that
  sends none.
  The same service can then appear both as a `SERVICE` target and as an
  `ADDRESS` target of the same name; the `ADDRESS` edge counts the calls
  whose callee span is missing from the trace.
- Spans without a `service.name` take no part.
- The window selects traces by their start time, as `traces` does. A linked
  span may lie outside it.

Pass an operation's `traceSearch` to `traces(search:)` to read the traces
behind it. It selects by the read spans' service, kind, name, and target
attributes, so it can return more traces than `calls` counts: search cannot
express which service a span's parent or child belongs to.

`trace(traceId:) { serviceMap { ... } }` returns the same edges for one trace.
It follows span links in both directions: a span the trace links to adds its
service as a `source`, and a span of another trace that links into this one
adds its service as a `target`. Either can have no span in the trace itself.

In the browser UI, the Services page shows this map under **Map**
(`/?view=map`), and a trace's detail view has a **Map** tab.

## Investigate metrics

### Read an overview

Use `latestValue` and `pointCount` when a summary or current glance value is
enough. The server resolves both for the whole page without returning point
history:

```graphql
{
  metrics(limit: 20, search: "store") {
    items { serviceName name type unit latestValue pointCount receivedAt }
  }
}
```

Use **Add filter** in the Metrics tab to keep conditions while changing the
free-text name search. Filters can be edited, disabled, enabled, or removed;
the URL preserves both enabled and disabled conditions.

Structured search supports `name`, `service_name`, `type`, `unit`,
`description`, `attributes.<key>`, and `resource.<key>`. For example,
`http service_name:api attributes.http.method:GET` combines a name substring
with exact service and series-attribute conditions. Quoted values are literal;
unquoted `*` is a wildcard, a leading `-` negates a condition, and numeric
attributes support comparisons such as `attributes.http.status_code:>=500`.
All conditions must match the same series. Matching metrics retain all their
series in the overview and detail; these filters do not narrow chart points.

The fields have different time semantics:

| Field | Meaning |
| --- | --- |
| `pointCount` | Number of derived points across all attribute series inside the requested `from`/`to` window. |
| `latestValue` | Derived value of the newest retained observation from the group's most recently active series, regardless of `from`/`to`. It is not an aggregation across attribute series. |

`latestValue` is null when no meaningful value can be derived, including a
baseline-only cumulative monotonic Sum or cumulative distribution, or a
distribution observation without a derivable average. Do not use it to report
a value inside a historical window.

### Read exact history

Use `metricPoints` when individual observations or a value inside a specific
window is required:

```graphql
query($service: String!, $name: String!, $from: Time!, $to: Time!) {
  metricPoints(serviceName: $service, name: $name, from: $from, to: $to) {
    timestamp value cumulative count countCumulative
    sum sumCumulative min max attributes
  }
}
```

Interpret point fields by metric type:

| Type | `value` | Other fields |
| --- | --- | --- |
| Gauge | Instantaneous sample. | The cumulative and distribution fields are null. |
| Sum | A delta Sum is already an interval value. A cumulative monotonic Sum is delta-derived. A cumulative non-monotonic Sum is returned as its source value. | For a monotonic Sum, `cumulative` is the exporter total for cumulative input. Delta-input totals are window-dependent as described below. |
| Histogram, Summary, ExponentialHistogram | Interval arithmetic mean (`sum / count`), or `0` when no average can be derived. Inspect `count` and `sum` before interpreting zero. | `count` and `sum` are interval deltas. `min` and `max` are sender-reported point extrema and are not delta-derived. |

For delta-temporality inputs, cumulative fields are window-dependent. The
running total starts at the selected GraphQL time window, so do not interpret
it as a retained-lifetime total. For cumulative-temporality inputs, cumulative
fields preserve the exporter's raw values.

A `(serviceName, name)` group can contain multiple attribute series.
`metricPoints` interleaves them in one timestamp-ordered list, and multiple
points can share a timestamp. Request `attributes` to distinguish different
point-attribute sets before calculating a latest value or trend.

Point attributes do not uniquely identify every underlying series. Resource
identity and instrumentation scope can create independent series with identical
point attributes, and `metricPoints` does not expose that per-point identity.
Such series cannot be separated through the current GraphQL API. Use
`metricAggregate` or `metricDistributionStats` when their server-side
cross-series combination matches the required result.

Use `metricAggregate` instead for server-side time buckets or attribute
grouping. Its `groupBy` list must contain at least one point-attribute name:

```graphql
query($service: String!, $name: String!, $from: Time!, $to: Time!) {
  metricAggregate(
    serviceName: $service
    name: $name
    groupBy: ["signal"]
    from: $from
    to: $to
  ) {
    groupValues
    points { timestamp value count sum min max }
  }
}
```

Set `bucketSeconds` to choose a fixed time-bucket width. When it is omitted,
otelop targets approximately 150 buckets across the metric's actual data
extent inside the requested window, rather than across the entire `from`/`to`
range.

Interpret aggregate values by metric type:

- Gauge: mean over time within each underlying series, then sum across series.
- Sum: delta and cumulative monotonic inputs are summed as interval values
  across series. Cumulative non-monotonic inputs (levels such as
  UpDownCounters) are averaged over time within each underlying series, then
  summed across series.
- Histogram, Summary, and ExponentialHistogram: total interval sum divided by
  total interval count. The returned value is `0` when no average can be
  derived; inspect `count` and `sum` before interpreting zero.

Aggregate `min` and `max` are reductions of sender-reported point extrema; they
are not delta-derived. For cumulative distributions, they can therefore still
describe cumulative point extrema while `count` and `sum` describe intervals.

For Histogram and ExponentialHistogram metrics, aggregate points also carry
`p50`, `p95`, and `p99`: estimates from each bucket's merged interval bucket
counts, equal to `metricDistributionStats` over that bucket's window. They are
null for other types and for a bucket without observations.

A series missing a requested `groupBy` attribute contributes to the empty
string (`""`) group instead of being dropped.

Both `metricAggregate` and `metricDistributionStats` accept an optional
`search` in the `metrics` search grammar, for example
`resource.deployment.environment.name:prod`. Unlike the `metrics` list, it
scopes individual series: only series matching every condition contribute.
Free text still matches the metric name, so text that does not match `name`
returns nothing.

### Read histogram statistics

Use `metricDistributionStats` for merged Histogram and ExponentialHistogram
statistics:

```graphql
query($service: String!, $name: String!, $from: Time!, $to: Time!) {
  metricDistributionStats(
    serviceName: $service
    name: $name
    from: $from
    to: $to
  ) {
    groupValues attributes count mean min max p50 p90 p95 p99
  }
}
```

Unlike `metricAggregate`, its `groupBy` argument is optional. Omitting it
groups by each complete point-attribute map. Summary quantiles cannot be merged
across points or attribute series, so a Summary metric returns no groups.
Percentiles are estimates interpolated from the sender's retained bucket
boundaries; coarse bucket layouts produce coarse estimates, not exact observed
values, and can look inconsistent with independently reduced `min` or `max`.

## Investigate logs

```graphql
query($from: Time!, $to: Time!, $search: String) {
  logs(limit: 100, from: $from, to: $to, search: $search) {
    hasNextPage
    endCursor
    items {
      id timestamp severityNumber severityText body serviceName traceId spanId
      trace { traceId hasError durationMs }
      span { spanId name statusCode }
    }
  }
}
```

`severityText` can be empty when the exporter does not set it. Request
`severityNumber` as well; `0` means unspecified. Grouping or filtering only by
non-empty severity text silently omits such records.

To retrieve every retained log correlated with one trace, query from the logs
side with `traceId`:

```graphql
query($traceId: String!) {
  logs(limit: 100, traceId: $traceId) {
    hasNextPage
    endCursor
    items {
      id timestamp severityNumber severityText body serviceName spanId
      span { spanId name statusCode }
    }
  }
}
```

When a non-empty `traceId` is supplied, `from` and `to` are ignored so the
query covers the trace's retained lifetime. `search` can still be supplied and
is applied together with the trace ID.

## Paginate complete results

The `traces`, `metrics`, and `logs` connections return `items`, `hasNextPage`,
`endCursor`, and `limit`. Pass `endCursor` as `after` for the next page. Start
again without `after` after changing any filter, including the time window,
search, or log `traceId`.

Do not describe a partial page as the complete result. Continue until
`hasNextPage` is false when the question requires an exhaustive count or a
claim that no matching signal exists.

## Safety

Prefer read-only surfaces: `otelop status`, GraphQL queries, and the browser UI.
Do not start, restart, or stop otelop without the user's permission.

The `clearSignals` mutation irreversibly deletes every retained signal. Never
call it without an explicit user request.

## Follow span links across traces

A span's `links` are its recorded references; `incomingLinks` finds retained
spans that reference it. For example, if a consumer records a link to the
original command, follow **Links** from consumer to command, and
**Referenced by** from command to consumer. Links do not change parentage.
If the link is instead recorded on a delivery span, navigate to that delivery
span first using the existing parent/child relationship.

Use `traces { items { traceId linkCount } }` to find starting points.
`Trace.linkCount` counts recorded outgoing links across retained spans,
including invalid contexts and repeated targets, but excluding dropped links
and incoming references. `Span.linkCount` has the same meaning for one span.

The following query loads a bounded page in each direction for one span,
independently of the trace list's time window and filters:

```graphql
query InvestigateSpanLinks($traceId: ID!, $spanId: ID!, $outgoingAfter: String, $incomingAfter: String) {
  trace(traceId: $traceId) {
    traceId
    linkCount
    span(spanId: $spanId) {
      spanId
      linkCount
      droppedLinksCount
      flags
      traceFlags
      traceState
      parentIsRemote
      links(first: 20, after: $outgoingAfter) {
        items {
          ordinal
          traceId
          spanId
          attributes
          traceState
          flags
          traceFlags
          isRemote
          droppedAttributesCount
          targetStatus
          target { traceId spanId name serviceName }
        }
        hasNextPage
        endCursor
      }
      incomingLinks(first: 20, after: $incomingAfter) {
        items {
          ordinal
          sourceTraceId
          sourceSpanId
          attributes
          source { traceId spanId name serviceName }
        }
        hasNextPage
        endCursor
      }
    }
  }
}
```

Link attributes belong to the recorded link, not to either endpoint span.
In the UI, selecting a span name opens that span's Details tab. **Link info**
opens the individual link's attributes and recorded context without changing
the selected span. The detail URL survives reloads and browser back/forward.

To inspect one link without paging through the list, use its source IDs and
zero-based `ordinal` (the UI displays ordinals starting at 1):

```graphql
query InspectSpanLink($sourceTraceId: ID!, $sourceSpanId: ID!, $ordinal: Int!) {
  spanLink(sourceTraceId: $sourceTraceId, sourceSpanId: $sourceSpanId, ordinal: $ordinal) {
    sourceTraceId
    sourceSpanId
    ordinal
    traceId
    spanId
    attributes
    flags
    traceState
    droppedAttributesCount
    targetStatus
    target { name serviceName }
  }
}
```

A null `spanLink` means the recorded link is not retained. A non-null link with
`target: null` still has readable attributes and IDs.

Both connections default to 20 items and accept `first` from 1 through 100.
Pass each connection's `endCursor` as its own `after` while `hasNextPage` is
true. Cursors are scoped to a particular span and direction. Outgoing links
preserve their recorded order; incoming links sort by source trace ID, source
span ID, then link ordinal. These are live pages, not a snapshot: refresh from
the first page to discover new incoming references that sort before your cursor.
A page limit never truncates stored links. `droppedLinksCount` and
`droppedAttributesCount` describe losses reported by the sender.

`targetStatus` distinguishes three cases:

- `AVAILABLE`: `target` contains the retained target span's summary.
- `NOT_FOUND`: `target` is null. Keep the IDs and attributes as evidence; do not
  infer whether sampling, retention, or delayed ingestion caused the absence.
  Refresh later if the target may still arrive.
- `INVALID_CONTEXT`: an empty, zero, or invalid ID makes navigation impossible.
  The received link is retained for inspection; `target` is null.

A missing trace or selected span itself returns null. Query failures are errors,
not evidence that a target is missing. Only decoded OTLP data can be retained;
malformed wire payloads can still be rejected by the OTLP receiver.

Both `Span` and `SpanLink` expose `flags`, `traceFlags`, and `traceState`.
`flags` preserves the complete unsigned 32-bit OTLP value (`UInt32`, a JSON
number), including unknown bits. `traceFlags` is its low byte. Historical spans
whose context was not captured return null for these fields. Received zero
flags and empty trace state remain `0` and `""`; they are not missing values.

`Span.parentIsRemote` describes the parent context, not the span itself.
`SpanLink.isRemote` describes the linked context. Both return true or false only
when the context-known bit (`0x100`) is set, using the remote bit (`0x200`);
otherwise they return null. Root spans always have null `parentIsRemote`.
Do not treat unknown as local, or sampling/remote flags as evidence that a
target is retained in this environment. Use `targetStatus` for availability.

Link context is the snapshot received from the sender. Resolving, updating,
or deleting the target does not replace that metadata; reading `incomingLinks`
does not reverse its meaning. Link attributes are distinct from attributes of
either span. These context fields are available through the API without adding
Local, Remote, or Sampled badges to the inspector.

Links ingested before this feature were not stored and cannot be recovered by
migration. Retention removes links with their source span; removing only their
target leaves the recorded reference available for investigation.
