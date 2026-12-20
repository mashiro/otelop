---
description: Investigate traces, metrics, and logs stored by otelop through its GraphQL API. Use when debugging an instrumented application, correlating signals, or querying exact telemetry values.
---
# Investigate telemetry

otelop exposes retained traces, metrics, and logs through a GraphQL API. This
page covers how to query it and how to read the results. The schema is
introspectable and describes every field, so use introspection for a type's
full field list. Use this workflow:

1. Send queries with `otelop query`, adding `--url` for an instance other than
   the background one on this machine.
2. Choose a narrow time window and, when useful, a text search.
3. Use a list query to find relevant signals.
4. Fetch detail only for the selected trace or metric.
5. Request `limit`, `hasNextPage`, and `endCursor` alongside `items`. Each page
   is capped at 1000 even if you request more. For complete results, pass
   `endCursor` as `after` until `hasNextPage` is false.

## Connect to the API

Send queries with `otelop query`. The query is the argument, each `-f` or `-F`
sets one GraphQL variable, and the JSON response is printed:

```sh
otelop query '
  query ($search: String, $from: Time, $limit: Int) {
    traces(search: $search, from: $from, limit: $limit) {
      limit hasNextPage endCursor
      items { traceId serviceName durationMs }
    }
  }' \
  -f search='service_name:"checkout" status_code:Error' \
  -f from=2026-08-02T06:07:00Z \
  -F limit=20
```

- `-f name=value` passes the value as a string.
- `-F name=value` turns `true`, `false`, `null`, and integers into JSON values;
  use `-f` for a string made of digits, such as an all-digit ID. `-F name=@path`
  reads the value from a file and `-F name=@-` from standard input, dropping
  one trailing newline.
- Repeat `name[]=value` to build a list, using only `-f` or only `-F` for one
  list. `name[]` alone is an empty list.
- Pass `-` as the query to read it from standard input.
- The query document holds one operation.

Without `--url`, the query goes to the background instance on this machine,
which `otelop status` reports. For any other instance, such as one running in
the foreground, in a container, or hosted elsewhere, pass its base URL with
`--url`, and ask the user if it is unknown. The API is served at the base URL
followed by `/graphql`.

A query document larger than 50 KB, or one that nests fields more than 15
levels deep, is rejected. Errors arrive as HTTP 200 with an `errors` array,
sometimes next to partial `data`. `otelop query` prints such a response and
then exits with an error.

## Choose a query

| Query | Use |
| --- | --- |
| `services` | Every retained `service.name` and its signal counts |
| `serviceMap` | Which service calls which, with calls, errors, and latency |
| `traces`, `trace` | Traces, their spans, and their logs |
| `spanLink`, `Span.links`, `Span.incomingLinks` | Links between spans of different traces |
| `metrics`, `metricPoints`, `metricAggregate`, `metricDistributionStats` | Metric values, history, grouped series, histogram statistics |
| `logs` | Log records and their trace and span |
| `filterSuggestions` | Keys and values usable in `search` |
| `matchingTraceIds(traceIds:, search:, from:, to:)` | Recheck which of up to 1000 known trace IDs still match a `traces` search and window |
| `status`, `config` | Runtime, signal counts, and storage state |

The only mutation is `clearSignals`; see [Safety](#safety). Request only the
fields needed.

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

`from` and `to` are optional on every query that takes them. An omitted
`from` defaults to now minus the retention period minus 24 hours, and an
omitted `to` to now plus 24 hours. Telemetry can arrive
late, so results for a window that ended within the last few minutes can still
change.

Returned timestamps carry a varying number of fractional digits. Parse them
before comparing or sorting; string order is not time order.

Time-window membership differs by signal:

- A trace is selected by its `startTime`, the earliest retained span start.
- A log is selected by its record timestamp.
- A metric group is selected when any attribute series overlaps the window.

## Search and filter

`search` holds free text and structured conditions, separated by spaces. An
`AND` between them is optional. The free text and every condition must match.

Free text is a case-insensitive literal substring match. `%` and `_` are
ordinary characters, not wildcards. Everything in `search` that is not a
condition forms one phrase, joined by single spaces, and the phrase must
appear as a whole: `timeout service_name:"api" retry` searches for
`timeout retry`, not for the two words separately. Next to a condition, the
word `AND` is a separator and cannot be searched for.

| Query | Fields searched by free text |
| --- | --- |
| `traces` | trace ID, span ID, span name, span status code, span status message, resource service name, and the JSON text of span attributes, resource attributes, and span events |
| `metrics` | metric name only |
| `logs` | body, resource service name, severity text, trace ID, and the JSON text of log attributes and resource attributes |

A structured condition is `field:value`. Every query accepts
`attributes.<key>` and `resource.<key>`, plus these fields:

| Query | Fields |
| --- | --- |
| `traces` | `trace_id`, `span_id`, `parent_span_id`, `service_name`, `name`, `kind`, `status_code`, `status_message`, `duration_ms` (milliseconds) |
| `metrics` | `name`, `service_name`, `type`, `unit`, `description` |
| `logs` | `trace_id`, `span_id`, `service_name`, `severity_text`, `severity_number`, `body` |

Attribute keys are case-sensitive and their dots are literal. The value takes
one of these forms:

| Form | Meaning |
| --- | --- |
| `field:value` | The whole scalar value matches, case-insensitively. An unquoted `*` matches any sequence. |
| `attributes.key:*` | The attribute is present and not null. |
| `field:"value"` | A JSON string in which `*` is an ordinary character. The value may contain spaces. The whole value still matches case-insensitively. |
| `field:~"val*"` | A quoted string in which `*` is a wildcard. |
| `field:>=500` | Numeric comparison with `>`, `>=`, `<`, or `<=`, for numeric attributes, `duration_ms`, and `severity_number`. |
| `-field:value` | Negation. A signal without that key also matches. |

Keep these rules in mind:

- A value matches whole, so `body:timeout` selects only a body that is exactly
  `timeout`. Use `body:*timeout*` for "contains".
- Text forms match strings, numbers, and booleans alike: `:200` and `:"200"`
  both select the number `200` and the string `"200"`. A comparison selects
  only attributes stored as numbers. `filterSuggestions` returns every value
  as a string and does not show which is stored.
- Free text and conditions on `traces` must all match one span, and any
  retained span of the trace may be that span. Negation is evaluated on that
  span too: `-attributes.rpc.method:*` selects traces with at least one span
  lacking the attribute. `search` cannot express "no span of the trace
  matches".
- Conditions on `metrics` must all match one series. The list still returns
  the whole metric group, with all its series.
- All-zero trace and span IDs count as absent.
- A search with an unbalanced quote, an empty key or value, or a malformed
  quoted string is treated entirely as free text.

For example:

- `traces(search: "service_name:\"api\" status_code:Error duration_ms:>500")`
  selects traces with an `api` span that failed and took over 500 ms.
  `status_code:Error` alone selects the traces that have a span with status
  `Error`, which is what `hasError` reports.
- `logs(search: "severity_number:>=17 service_name:\"api\" timeout")` selects
  `api` logs at error severity or above that contain `timeout`.

Use `filterSuggestions` to discover what can be filtered on. `signal` is
`logs`, `traces`, or `metrics`. Without `key` it returns up to 1000 sorted
filter keys: the fields above, plus the `attributes.<key>` and
`resource.<key>` names present in the window. With `key` it returns up to 20
sorted scalar values of that key. `input` narrows either list by
case-insensitive substring. The result ignores any `search` in use:

```graphql
query($from: Time, $to: Time) {
  keys: filterSuggestions(signal: "traces", from: $from, to: $to)
  routes: filterSuggestions(signal: "traces", key: "attributes.http.route", input: "/api", from: $from, to: $to)
}
```

## List services

Start with `services` to learn which `service.name` values have telemetry in
the window:

```graphql
query($from: Time, $to: Time) {
  signalCounts(from: $from, to: $to) { traceCount logCount metricCount }
  services(from: $from, to: $to) {
    name sdkLanguage traceCount logCount metricCount lastSeen
  }
}
```

Use `signalCounts` for unfiltered totals. It includes unnamed services and
counts a trace spanning multiple services only once.

Each per-service count equals what the matching list returns for
`service_name:"<name>"` over the same window. That filter is
case-insensitive, so names that differ only by case share their counts. A
service with retained data but nothing in the window is listed with zero
counts. `lastSeen` ignores the window.

## Investigate traces

Scan summaries first:

```graphql
query($from: Time!, $to: Time!, $search: String) {
  traces(limit: 100, from: $from, to: $to, search: $search) {
    limit
    hasNextPage
    endCursor
    items {
      traceId startTime serviceName durationMs hasError spanCount
      rootSpan { name }
    }
  }
}
```

List items accept the same fields as `trace`, including `spans`, so a small
page can carry its spans when every match needs them. Otherwise fetch only the
selected trace:

```graphql
query($id: ID!) {
  trace(traceId: $id) {
    traceId startTime durationMs hasError
    spans {
      spanId parentSpanId name kind serviceName startTime durationMs
      statusCode statusMessage attributes
    }
    logs { timestamp severityNumber severityText body attributes }
  }
}
```

`Trace.logs` returns every log of the trace at once. For a paginated or
searched list of them, use `logs(traceId:)`; see [Investigate
logs](#investigate-logs).

To find traces involving a service, use `search` (for example,
`service_name:ec-*`) before pagination. Filtering a single page locally can
miss older matches. The trace's `serviceName` comes from the root span or,
if missing, the earliest retained span. A different span can match the search.

A root span has `parentSpanId: ""`, and `rootSpan` is null when the trace's
root span is not retained.

A trace that exceeds 10,000 retained spans is dropped as a whole: it is absent
from `traces`, and `trace(traceId:)` returns null for it, as it does for a
trace removed by retention or size cleanup.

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
only the edges that `service.name` makes or receives; it must equal the name
exactly, including case. Omit it for the whole map. `operations` returns the
most-called span names of an edge, up to `first` (1 through 100, default 10);
compare its length with `operationCount` before describing the list as
complete.

An edge counts calls of three kinds:

| Call | `target.kind` | Figures are read from |
| --- | --- | --- |
| A span whose parent belongs to another service | `SERVICE` | The caller's span when its kind is `Client` or `Producer`, otherwise the callee's span |
| A span that links to a span of another service; `async` is true | `SERVICE` | The linking span. Several links from one span to one service are one call |
| A `Client` or `Producer` span with no child span in another service and no span of another service linking to it | `DATABASE`, `MESSAGING`, or `ADDRESS` | That span |

`errors` counts read spans whose `statusCode` is `Error`, and the percentiles
are of their duration in milliseconds. `spanService` and `spanKind` on an
operation say which side was read.

A target that sends no spans is named by the calling span's attributes:
`target.name` is `db.system.name`, otherwise `messaging.system.name`, otherwise
`server.address`. `target.attributes` holds only the group that named it:
`db.system.name` and `db.namespace`, or `messaging.system.name` and
`messaging.destination.name`, or `server.address`. Each distinct combination is
its own target, so two edges can share a `target.name`. A calling span with
none of them is not counted. Neither is one whose child span is itself a call,
such as an RPC span around the HTTP request that carries it: the child is the
call. A span that names a database or messaging system stays the call when its
child, in the same service, names only an address. A call a service makes to
itself, answered by a `Server` or `Consumer` span of the same service, is not
an edge.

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
- A linked span may lie outside the window.

Pass an operation's `traceSearch` to `traces(search:)` to read the traces
behind it. It selects by the read spans' service, kind, and name, plus the
target attributes of a `DATABASE`, `MESSAGING`, or `ADDRESS` target. The
number of traces can differ from `calls`: one trace can hold several calls,
and search cannot express which service a span's parent or child belongs to,
so operations of two `SERVICE` edges with the same caller, kind, and span name
share one search.

`trace(traceId:) { serviceMap { ... } }` returns the same edges for one trace.
It follows span links in both directions: a span the trace links to adds its
service as a `source`, and a span of another trace that links into this one
adds its service as a `target`. Either can have no span in the trace itself.

## Follow span links across traces

A span's `links` are its recorded references; `incomingLinks` finds retained
spans that reference it. For example, if a consumer records a link to the
original command, follow `links` from consumer to command, and
`incomingLinks` from command to consumer. Links do not change parentage.
If the link is instead recorded on a delivery span, navigate to that delivery
span first using the existing parent/child relationship.

Use `traces { items { traceId linkCount } }` to find starting points.
`search` cannot filter on links.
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
      links(first: 20, after: $outgoingAfter) {
        items {
          ordinal
          traceId
          spanId
          attributes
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

To inspect one link without paging through the list, use its source IDs and
zero-based `ordinal`:

```graphql
query InspectSpanLink($sourceTraceId: ID!, $sourceSpanId: ID!, $ordinal: Int!) {
  spanLink(sourceTraceId: $sourceTraceId, sourceSpanId: $sourceSpanId, ordinal: $ordinal) {
    sourceTraceId
    sourceSpanId
    ordinal
    traceId
    spanId
    attributes
    droppedAttributesCount
    targetStatus
    target { name serviceName }
  }
}
```

A null `spanLink` means the recorded link is not retained.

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
not evidence that a target is missing.

`Span` and `SpanLink` also expose the received context: `flags`,
`traceFlags`, `traceState`, `Span.parentIsRemote`, and `SpanLink.isRemote`.
On `Span`, and for `SpanLink.isRemote`, null means the value was not captured
or not specified by the sender; it does not mean zero, empty, or local. The
other `SpanLink` values are always present. None of them says whether a target
is retained: use `targetStatus` for that.

Link context is the snapshot received from the sender; a change to the target
does not replace it. Retention removes links with their source span; removing
only their target leaves the recorded reference available for investigation.

## Investigate metrics

### Read an overview

Queries that select only metric metadata (such as `name` and `unit`) skip
the point-count and latest-value calculations.

Use `latestValue` and `pointCount` when a summary or current glance value is
enough. The server resolves both for the whole page without returning point
history, so do not request `dataPoints` for every item of a metrics page:

```graphql
{
  metrics(limit: 20, search: "store") {
    limit hasNextPage endCursor
    items {
      serviceName name type unit temporality isMonotonic
      latestValue pointCount receivedAt
    }
  }
}
```

`temporality` (`cumulative` or `delta`) and `isMonotonic` are set for a Sum and
null for other types. Read them before interpreting a Sum's point values: the
tables below distinguish delta, cumulative monotonic, and cumulative
non-monotonic Sums.

`search` follows [Search and filter](#search-and-filter). For example,
`http service_name:api attributes.http.method:GET` combines a name substring
with service and series-attribute conditions.

The fields have different time semantics:

| Field | Meaning |
| --- | --- |
| `pointCount` | Number of derived points across all attribute series inside the requested `from`/`to` window. |
| `latestValue` | Derived value of the newest retained observation from the group's most recently active series, regardless of `from`/`to`. It is not an aggregation across attribute series. |

`latestValue` is null when no meaningful value can be derived, including a
baseline-only cumulative monotonic Sum or cumulative distribution, or a
distribution observation without a derivable average.

### Read exact history

Use `metricPoints` when individual observations or a value inside a specific
window is required:

```graphql
query($service: String!, $name: String!, $from: Time!, $to: Time!) {
  metricPoints(serviceName: $service, name: $name, from: $from, to: $to) {
    id seriesKey timestamp value cumulative count countCumulative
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

A delta-derived value is the difference from the previous observation of the
same series. When the series restarted in between, the observation is
returned whole instead. A restart shows as a changed start timestamp or as a
value or count lower than the previous one. For a histogram it also shows in
the buckets: one that holds fewer observations than before, an
ExponentialHistogram scale that went up, or a zero threshold that went down.
A distribution's `sum` follows its `count` in this.

For delta-temporality inputs, cumulative fields are window-dependent. The
running total starts at the selected GraphQL time window, so do not interpret
it as a retained-lifetime total. For cumulative-temporality inputs, cumulative
fields preserve the exporter's raw values.

A `(serviceName, name)` group can contain multiple attribute series.
`metricPoints` returns all of them in one unpaginated list, oldest first, and
multiple points can share a timestamp. Group points by `seriesKey` before
calculating a latest value or trend.

`seriesKey` is the opaque identity of the underlying series: resource,
instrumentation scope, metric metadata, and point attributes. Point attributes
alone do not identify a series, because resource identity and instrumentation
scope can create independent series with identical point attributes. `id`
identifies one point and stays stable while the point is retained.

Use `metricAggregate` instead for server-side time buckets or attribute
grouping. `groupBy` is required: list point-attribute names to get one series
per combination of their values, or pass `[]` for a single series covering the
whole metric, with empty `groupValues`:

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
range. A point's `timestamp` is the start of its bucket. Buckets align to
multiples of the width, so the first can start before `from`. A bucket without
data has no point.

Interpret aggregate values by metric type:

- Gauge: mean over time within each underlying series, then sum across series.
- Sum: delta and cumulative monotonic inputs are summed as interval values
  across series. Cumulative non-monotonic inputs (levels such as
  UpDownCounters) are averaged over time within each underlying series, then
  summed across series.
- Histogram, Summary, and ExponentialHistogram: total interval sum divided by
  total interval count, or `0` when no average can be derived, as for points.

Aggregate `min` and `max` are reductions of sender-reported point extrema; they
are not delta-derived. For cumulative distributions, they can therefore still
describe cumulative point extrema while `count` and `sum` describe intervals.

For Histogram and ExponentialHistogram metrics, aggregate points also carry
`p50`, `p95`, and `p99`: estimates from each bucket's merged interval bucket
counts, equal to `metricDistributionStats` over that bucket's window. They are
null for other types and for a bucket without observations.

A cumulative histogram is differenced bucket by bucket. For an
ExponentialHistogram the previous observation is first merged down to the
scale of the current one, so a sender that lowers its scale or changes its
bucket range loses nothing. When the current observation has a larger zero
threshold, the buckets under it count as part of the zero bucket; a threshold
inside a bucket the previous observation occupies is raised to the end of
that bucket. Explicit bounds that changed without a restart cannot be
subtracted: that observation is left out of the percentiles while `count`
and `sum` still include it.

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
groups by each complete point-attribute map, returned in `attributes` with
empty `groupValues`; with `groupBy`, `groupValues` is filled and `attributes`
is empty. `groupBy: []` returns one group for the whole metric, with both
empty. Summary quantiles cannot be merged
across points or attribute series, so a Summary metric returns no groups.
`count` and `mean` cover the observations `metricPoints` reports for the same
window. Percentiles are null when none of them came with buckets that could
be differenced.
Percentiles are estimates interpolated from the sender's retained bucket
boundaries; coarse bucket layouts produce coarse estimates, not exact observed
values, and can look inconsistent with independently reduced `min` or `max`.

## Investigate logs

```graphql
query($from: Time!, $to: Time!, $search: String) {
  logs(limit: 100, from: $from, to: $to, search: $search) {
    limit
    hasNextPage
    endCursor
    items {
      id timestamp observedTimestamp severityNumber severityText body
      serviceName traceId spanId attributes resource
      trace { traceId hasError durationMs }
      span { spanId name statusCode }
    }
  }
}
```

A log without trace context has `traceId: ""` and `spanId: ""`.
`severityNumber` and `severityText` are independent and both optional: a
record can carry either one without the other. An unset `severityNumber` is
`0` and an unset `severityText` is empty; 13 and above is WARN or higher, and
17 and above is ERROR or higher. Grouping or filtering by one field alone
silently omits the records that set only the other.

To retrieve every retained log correlated with one trace, query from the logs
side with `traceId`. This argument is a `String`, while `trace(traceId:)`
takes an `ID`, so the two need separate variables in one query:

```graphql
query($traceId: String!) {
  logs(limit: 100, traceId: $traceId) {
    limit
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

## Read runtime and storage state

```graphql
{
  status {
    version uptimeMs
    config { retention maxSize traceCount metricCount logCount }
    storage {
      fileSizeBytes maxSizeBytes oldestTimestamp newestTimestamp
      lastSweep { startedAt deletedRows error }
    }
  }
}
```

The top-level `config` query returns the same object as `status.config`.
`oldestTimestamp` and `newestTimestamp` bound the retained data, and
`lastSweep` is null until a cleanup has run in this process. The
`configuration` page lists the remaining `storage` fields.

## Paginate complete results

The `traces`, `metrics`, and `logs` connections return `items`, `hasNextPage`,
`endCursor`, and `limit`. Pass `endCursor` as `after` for the next page. Start
again without `after` after changing any filter, including the time window,
search, or log `traceId`.

`limit` defaults to 50 and is capped at 1000; a larger value is reduced to
1000 without an error. A `limit` of 0 or less means 50 for `traces` and
`logs`, and 1000 for `metrics`. The returned `limit` is the page size actually
applied.

Each list is ordered newest first: `traces` by `startTime`, `logs` by
`timestamp`, and `metrics` by the group's most recently received point.

Do not describe a partial page as the complete result. Continue until
`hasNextPage` is false when the question requires an exhaustive count or a
claim that no matching signal exists.

## Safety

Prefer read-only surfaces: `otelop status` and GraphQL queries.
Do not start, restart, or stop otelop without the user's permission.

The `clearSignals` mutation irreversibly deletes every retained signal. Never
call it without an explicit user request.
