package graphql

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"

	gql "github.com/graph-gophers/graphql-go"

	"github.com/google/uuid"
	"github.com/mashiro/otelop/internal/storage"
)

// Resolver is the root resolver for the GraphQL schema. It holds the storage
// reference shared with every sub-resolver so nested fields (e.g. Trace.logs)
// can reach back for correlated data without threading extra state through.
type Resolver struct {
	storage *storage.Storage
	runtime RuntimeInfo
}

// fullWindow is the default time range for traces/metrics/logs queries when
// no explicit from/to args are given: the entire retention window, padded
// with slack on both ends so retention-boundary sweeps and clock skew never
// clip data a caller expects to see. Mirrors the task spec exactly.
func (r *Resolver) fullWindow() (from, to time.Time) {
	now := time.Now()
	const slack = 24 * time.Hour
	return now.Add(-r.runtime.Retention - slack), now.Add(slack)
}

// graphQLListDefaultLimit and graphQLListMaxLimit bound every top-level
// connection's page size at the GraphQL boundary, independent of storage's
// own "limit <= 0 means unlimited" sentinel (see query_trace.go's pageLimit
// doc comment). That sentinel exists for storage's internal callers (e.g.
// internal/broadcast's predecessor batches) and stays as-is; a GraphQL
// caller reaching it directly — e.g. traces(limit:0){spans{trace{logs{...}}}}
// — would otherwise get every retained trace's full span/log graph in one
// response, combinatorially worse once combined with the schema's circular
// edges (see schema.go's MaxDepth comment).
//
// graphQLListDefaultLimit (50) matches schema.graphql's declared
// `limit: Int = 50`, the value graph-gophers substitutes when a caller
// omits the argument entirely — a resolver only ever observes limit <= 0
// when a caller explicitly passes it. Clamping to the same number keeps
// "explicitly zero" and "omitted" behaviorally identical for traces/logs,
// values no real frontend caller sends today: hooks/use-trace-list-page.ts
// and hooks/use-log-list-page.ts always pass an explicit positive
// SIGNAL_PAGE_SIZE (100).
//
// graphQLListMaxLimit (1000) is the hard ceiling every connection clamps
// down to when asked for more, and also clampUnboundedLimit's target for
// limit <= 0 on the metrics query. That's a deliberate asymmetry: unlike
// traces/logs, hooks/use-initial-load.ts and hooks/use-metric-list-search.ts
// intentionally send an explicit `limit: 0` today to mean "every metric
// group". Real (service, metric name) group cardinality stays far below
// four figures, so clamping that sentinel to 1000 rather than 50 keeps that
// existing behavior working in practice while still bounding the worst case.
const (
	graphQLListDefaultLimit = 50
	graphQLListMaxLimit     = 1000
)

// clampLimit bounds a client-supplied `limit` argument to
// [1, graphQLListMaxLimit], substituting graphQLListDefaultLimit for
// storage's "unlimited" sentinel (limit <= 0). Used by traces and logs.
func clampLimit(limit int32) int32 {
	return clampLimitTo(limit, graphQLListDefaultLimit)
}

// clampUnboundedLimit is clampLimit's counterpart for connections whose
// zero/negative sentinel must keep meaning "as many as we're willing to
// serve" rather than shrink to the ordinary page-size default — see the
// metrics case in the doc comment above. Used by metrics.
func clampUnboundedLimit(limit int32) int32 {
	return clampLimitTo(limit, graphQLListMaxLimit)
}

func clampLimitTo(limit, zeroDefault int32) int32 {
	switch {
	case limit <= 0:
		return zeroDefault
	case limit > graphQLListMaxLimit:
		return graphQLListMaxLimit
	default:
		return limit
	}
}

// stringArg unwraps an optional GraphQL string argument to storage's plain
// "" (no-op filter) sentinel, since a nil `search` arg (omitted or explicit
// null) means "no search" the same way an empty string does.
func stringArg(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (r *Resolver) resolveWindow(from, to *gql.Time) (time.Time, time.Time) {
	f, t := r.fullWindow()
	if from != nil {
		f = from.Time
	}
	if to != nil {
		t = to.Time
	}
	return f, t
}

func (r *Resolver) Config(ctx context.Context) (*ConfigResolver, error) {
	traces, metrics, logs, err := r.storage.Counts(ctx)
	if err != nil {
		return nil, err
	}
	return &ConfigResolver{
		storagePath:     r.runtime.StoragePath,
		retention:       r.runtime.RetentionDisplay,
		maxSize:         r.runtime.MaxSizeDisplay,
		renderWindowMax: int32(r.runtime.RenderWindowMax),
		traceCount:      int32(traces), metricCount: int32(metrics), logCount: int32(logs),
	}, nil
}

func (r *Resolver) Status() *StatusResolver {
	return &StatusResolver{parent: r}
}

type StatusResolver struct {
	parent *Resolver
}

func (s *StatusResolver) Version() string { return s.parent.runtime.Version }
func (s *StatusResolver) StartedAt() gql.Time {
	return gql.Time{Time: s.parent.runtime.StartedAt.UTC()}
}
func (s *StatusResolver) UptimeMs() float64 {
	return float64(time.Since(s.parent.runtime.StartedAt).Milliseconds())
}
func (s *StatusResolver) HTTPAddr() string     { return s.parent.runtime.HTTPAddr }
func (s *StatusResolver) OTLPGrpcAddr() string { return s.parent.runtime.OTLPGRPCAddr }
func (s *StatusResolver) OTLPHTTPAddr() string { return s.parent.runtime.OTLPHTTPAddr }
func (s *StatusResolver) Exporters() []*ExporterStatusResolver {
	out := make([]*ExporterStatusResolver, len(s.parent.runtime.Exporters))
	for i, e := range s.parent.runtime.Exporters {
		out[i] = &ExporterStatusResolver{info: e}
	}
	return out
}
func (s *StatusResolver) Debug() bool      { return s.parent.runtime.Debug }
func (s *StatusResolver) LogLevel() string { return s.parent.runtime.LogLevel }
func (s *StatusResolver) Config(ctx context.Context) (*ConfigResolver, error) {
	return s.parent.Config(ctx)
}

type ExporterStatusResolver struct {
	info ExporterInfo
}

func (e *ExporterStatusResolver) Name() string     { return e.info.Name }
func (e *ExporterStatusResolver) URL() string      { return e.info.URL }
func (e *ExporterStatusResolver) Protocol() string { return e.info.Protocol }

func (s *StatusResolver) DBSizeBytes(ctx context.Context) (float64, error) {
	stats, err := s.parent.storage.DBStats(ctx)
	if err != nil {
		return 0, err
	}
	return float64(stats.FileSizeBytes), nil
}

func (s *StatusResolver) Storage(ctx context.Context) (*StorageStatusResolver, error) {
	stats, err := s.parent.storage.Stats(ctx)
	if err != nil {
		return nil, err
	}
	lastSweep, hasLastSweep := s.parent.storage.LastSweep()
	nextSweepAt, hasNextSweepAt := s.parent.storage.NextSweepAt()
	return &StorageStatusResolver{
		stats:          stats,
		maxSize:        s.parent.storage.MaxSize(),
		memoryLimit:    s.parent.storage.MemoryLimit(),
		retention:      s.parent.storage.Retention(),
		sweepInterval:  s.parent.storage.SweepInterval(),
		lastSweep:      lastSweep,
		hasLastSweep:   hasLastSweep,
		nextSweepAt:    nextSweepAt,
		hasNextSweepAt: hasNextSweepAt,
	}, nil
}

type StorageStatusResolver struct {
	stats          storage.Stats
	maxSize        int64
	memoryLimit    int64
	retention      time.Duration
	sweepInterval  time.Duration
	lastSweep      storage.SweepResult
	hasLastSweep   bool
	nextSweepAt    time.Time
	hasNextSweepAt bool
}

func (r *StorageStatusResolver) FileSizeBytes() float64 { return float64(r.stats.FileSizeBytes) }
func (r *StorageStatusResolver) WalSizeBytes() float64  { return float64(r.stats.WALSizeBytes) }
func (r *StorageStatusResolver) DatabaseSizeBytes() float64 {
	return float64(r.stats.DatabaseSizeBytes)
}
func (r *StorageStatusResolver) TotalBlocks() float64      { return float64(r.stats.TotalBlocks) }
func (r *StorageStatusResolver) UsedBlocks() float64       { return float64(r.stats.UsedBlocks) }
func (r *StorageStatusResolver) FreeBlocks() float64       { return float64(r.stats.FreeBlocks) }
func (r *StorageStatusResolver) MemoryUsageBytes() float64 { return float64(r.stats.MemoryUsageBytes) }
func (r *StorageStatusResolver) TempStorageBytes() float64 { return float64(r.stats.TempStorageBytes) }
func (r *StorageStatusResolver) MaxSizeBytes() float64     { return float64(r.maxSize) }
func (r *StorageStatusResolver) MemoryLimitBytes() float64 { return float64(r.memoryLimit) }
func (r *StorageStatusResolver) RetentionMs() float64      { return float64(r.retention.Milliseconds()) }
func (r *StorageStatusResolver) SweepIntervalMs() float64 {
	return float64(r.sweepInterval.Milliseconds())
}

func (r *StorageStatusResolver) Tables() []*TableRowCountResolver {
	tables := make([]*TableRowCountResolver, len(r.stats.Tables))
	for i, t := range r.stats.Tables {
		tables[i] = &TableRowCountResolver{name: t.Name, rows: t.Rows}
	}
	return tables
}

func (r *StorageStatusResolver) OldestTimestamp() *gql.Time {
	if !r.stats.HasData {
		return nil
	}
	return &gql.Time{Time: r.stats.OldestTimestamp}
}

func (r *StorageStatusResolver) NewestTimestamp() *gql.Time {
	if !r.stats.HasData {
		return nil
	}
	return &gql.Time{Time: r.stats.NewestTimestamp}
}

func (r *StorageStatusResolver) NextSweepAt() *gql.Time {
	if !r.hasNextSweepAt {
		return nil
	}
	return &gql.Time{Time: r.nextSweepAt.UTC()}
}

func (r *StorageStatusResolver) LastSweep() *SweepResultResolver {
	if !r.hasLastSweep {
		return nil
	}
	return &SweepResultResolver{result: r.lastSweep}
}

type TableRowCountResolver struct {
	name string
	rows int64
}

func (t *TableRowCountResolver) Name() string  { return t.name }
func (t *TableRowCountResolver) Rows() float64 { return float64(t.rows) }

type SweepResultResolver struct {
	result storage.SweepResult
}

func (s *SweepResultResolver) StartedAt() gql.Time { return gql.Time{Time: s.result.StartedAt.UTC()} }
func (s *SweepResultResolver) DurationMs() float64 {
	return float64(s.result.Duration.Milliseconds())
}
func (s *SweepResultResolver) DeletedRows() float64     { return float64(s.result.DeletedRows) }
func (s *SweepResultResolver) MaxSizeIterations() int32 { return int32(s.result.MaxSizeIterations) }
func (s *SweepResultResolver) Error() string            { return s.result.Error }

func (r *Resolver) MatchingTraceIds(ctx context.Context, args struct {
	TraceIds []string
	From     *gql.Time
	To       *gql.Time
	Search   string
}) ([]string, error) {
	if len(args.TraceIds) > 1000 {
		return nil, fmt.Errorf("at most 1000 trace IDs per request")
	}
	from, to := r.resolveWindow(args.From, args.To)
	return r.storage.MatchingTraceIDs(ctx, args.TraceIds, from, to, args.Search)
}

func (r *Resolver) FilterSuggestions(ctx context.Context, args struct {
	Signal string
	Key    *string
	Input  string
	From   *gql.Time
	To     *gql.Time
}) ([]string, error) {
	from, to := r.resolveWindow(args.From, args.To)
	return r.storage.FilterSuggestions(ctx, args.Signal, stringArg(args.Key), args.Input, from, to)
}

func (r *Resolver) SignalCounts(ctx context.Context, args struct {
	From *gql.Time
	To   *gql.Time
}) (*signalCountsResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	counts, err := r.storage.SignalCounts(ctx, from, to)
	if err != nil {
		return nil, err
	}
	return &signalCountsResolver{counts}, nil
}

type signalCountsResolver struct{ counts storage.SignalCounts }

func (r *signalCountsResolver) TraceCount() int32  { return int32(r.counts.TraceCount) }
func (r *signalCountsResolver) LogCount() int32    { return int32(r.counts.LogCount) }
func (r *signalCountsResolver) MetricCount() int32 { return int32(r.counts.MetricCount) }

func (r *Resolver) Services(ctx context.Context, args struct {
	From *gql.Time
	To   *gql.Time
}) ([]*ServiceSummaryResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	items, err := r.storage.Services(ctx, from, to)
	if err != nil {
		return nil, err
	}
	out := make([]*ServiceSummaryResolver, len(items))
	for i := range items {
		out[i] = &ServiceSummaryResolver{s: items[i]}
	}
	return out, nil
}

type ServiceSummaryResolver struct {
	s storage.ServiceSummary
}

func (r *ServiceSummaryResolver) Name() string         { return r.s.Name }
func (r *ServiceSummaryResolver) SdkLanguage() *string { return r.s.SDKLanguage }
func (r *ServiceSummaryResolver) TraceCount() int32    { return int32(r.s.TraceCount) }
func (r *ServiceSummaryResolver) LogCount() int32      { return int32(r.s.LogCount) }
func (r *ServiceSummaryResolver) MetricCount() int32   { return int32(r.s.MetricCount) }
func (r *ServiceSummaryResolver) LastSeen() *gql.Time {
	if r.s.LastSeen == nil {
		return nil
	}
	return &gql.Time{Time: *r.s.LastSeen}
}

type TracesArgs struct {
	Limit  int32
	After  *string
	From   *gql.Time
	To     *gql.Time
	Search *string
}

func (r *Resolver) Traces(ctx context.Context, args TracesArgs) (*ConnectionResolver[*TraceResolver], error) {
	from, to := r.resolveWindow(args.From, args.To)
	after, err := decodeTraceCursor(args.After)
	if err != nil {
		return nil, err
	}
	limit := clampLimit(args.Limit)
	items, hasNextPage, err := r.storage.TracesPage(ctx, from, to, after, int(limit), stringArg(args.Search))
	if err != nil {
		return nil, err
	}
	resolved := make([]*TraceResolver, len(items))
	for i := range items {
		resolved[i] = newTraceResolver(r.storage, items[i])
	}
	return newConnection(resolved, hasNextPage, limit, traceEndCursor(items), func(item *TraceResolver) *TraceResolver { return item }), nil
}

type TraceArgs struct {
	TraceID gql.ID
}

func (r *Resolver) Trace(ctx context.Context, args TraceArgs) (*TraceResolver, error) {
	summaries, err := r.storage.TraceSummariesByIDs(ctx, []string{string(args.TraceID)})
	if err != nil {
		return nil, err
	}
	if len(summaries) == 0 {
		return nil, nil
	}
	return newTraceResolver(r.storage, summaries[0]), nil
}

type MetricsArgs struct {
	Limit  int32
	After  *string
	From   *gql.Time
	To     *gql.Time
	Search *string
}

func (r *Resolver) Metrics(ctx context.Context, args MetricsArgs) (*ConnectionResolver[*MetricResolver], error) {
	from, to := r.resolveWindow(args.From, args.To)
	after, err := decodeMetricCursor(args.After)
	if err != nil {
		return nil, err
	}
	limit := clampUnboundedLimit(args.Limit)
	summaryStats := gql.HasSelectedField(ctx, "items.pointCount") || gql.HasSelectedField(ctx, "items.latestValue")
	items, hasNextPage, err := r.storage.MetricsPageSearch(ctx, from, to, after, int(limit), stringArg(args.Search), summaryStats)
	if err != nil {
		return nil, err
	}
	return newConnection(items, hasNextPage, limit, metricEndCursor(items), func(m storage.MetricSummary) *MetricResolver {
		return &MetricResolver{storage: r.storage, m: m, from: from, to: to}
	}), nil
}

type LogsArgs struct {
	Limit   int32
	After   *string
	TraceID *string
	From    *gql.Time
	To      *gql.Time
	Search  *string
}

func (r *Resolver) Logs(ctx context.Context, args LogsArgs) (*ConnectionResolver[*LogResolver], error) {
	var (
		items       []storage.LogDetail
		hasNextPage bool
		err         error
	)
	after, err := decodeLogCursor(args.After)
	if err != nil {
		return nil, err
	}
	limit := clampLimit(args.Limit)
	if args.TraceID != nil && *args.TraceID != "" {
		// Trace correlation is a retained-history filter rather than a time
		// window. Search remains an independent predicate and composes with it.
		items, hasNextPage, err = r.storage.LogsPageByTraceID(ctx, *args.TraceID, after, int(limit), stringArg(args.Search))
	} else {
		from, to := r.resolveWindow(args.From, args.To)
		items, hasNextPage, err = r.storage.LogsPage(ctx, from, to, after, int(limit), stringArg(args.Search))
	}
	if err != nil {
		return nil, err
	}
	return newConnection(items, hasNextPage, limit, logEndCursor(items), func(l storage.LogDetail) *LogResolver {
		return &LogResolver{storage: r.storage, l: l}
	}), nil
}

type MetricAggregateArgs struct {
	ServiceName   string
	Name          string
	GroupBy       []string
	BucketSeconds *int32
	From          *gql.Time
	To            *gql.Time
	Search        *string
}

func (r *Resolver) MetricAggregate(ctx context.Context, args MetricAggregateArgs) ([]*AggregateSeriesResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	// A nil/omitted bucketSeconds becomes 0, storage.MetricAggregate's
	// "auto-size against the real data extent" sentinel (see its doc
	// comment) — never a fixed fallback window computed here.
	var bucket time.Duration
	if args.BucketSeconds != nil {
		bucket = time.Duration(*args.BucketSeconds) * time.Second
	}
	// Percentiles cost a second pass over histogram points; skip it for the
	// charts that never select them.
	percentiles := gql.HasSelectedField(ctx, "points.p50") || gql.HasSelectedField(ctx, "points.p95") ||
		gql.HasSelectedField(ctx, "points.p99")
	series, err := r.storage.MetricAggregate(ctx, args.ServiceName, args.Name, args.GroupBy,
		bucket, from, to, stringArg(args.Search), percentiles)
	if err != nil {
		return nil, err
	}
	out := make([]*AggregateSeriesResolver, len(series))
	for i := range series {
		out[i] = &AggregateSeriesResolver{series: series[i]}
	}
	return out, nil
}

type MetricPointsArgs struct {
	ServiceName string
	Name        string
	From        *gql.Time
	To          *gql.Time
}

// MetricPoints is the single-metric counterpart to metrics { dataPoints }
// (issue #162): it calls the same predecessor-aware derivation
// path MetricResolver.DataPoints does, so a metric detail view can fetch just
// the group it's displaying instead of the whole metrics page to extract one
// group client-side (see hooks/use-metric-range-points.ts).
func (r *Resolver) MetricPoints(ctx context.Context, args MetricPointsArgs) ([]*DataPointResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	points, err := r.storage.MetricPointsWithPredecessors(ctx, args.ServiceName, args.Name, from, to)
	if err != nil {
		return nil, err
	}
	filtered := filterDerivedPointsInWindow(points, from, to)
	out := make([]*DataPointResolver, len(filtered))
	for i := range filtered {
		out[i] = &DataPointResolver{dp: filtered[i]}
	}
	return out, nil
}

type MetricDistributionStatsArgs struct {
	ServiceName string
	Name        string
	GroupBy     *[]string
	From        *gql.Time
	To          *gql.Time
	Search      *string
}

func (r *Resolver) MetricDistributionStats(ctx context.Context, args MetricDistributionStatsArgs) ([]*DistributionSeriesResolver, error) {
	from, to := r.resolveWindow(args.From, args.To)
	var groupBy []string
	if args.GroupBy != nil {
		groupBy = *args.GroupBy
	}
	series, err := r.storage.MetricDistributionStats(ctx, args.ServiceName, args.Name, groupBy, from, to, stringArg(args.Search))
	if err != nil {
		return nil, err
	}
	out := make([]*DistributionSeriesResolver, len(series))
	for i := range series {
		out[i] = &DistributionSeriesResolver{series: series[i]}
	}
	return out, nil
}

func (r *Resolver) ClearSignals(ctx context.Context) (bool, error) {
	if err := r.storage.Clear(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// ConfigResolver holds a snapshot of storage configuration and live counts,
// captured once at resolve time so field access doesn't re-query per field.
type ConfigResolver struct {
	storagePath, retention, maxSize   string
	renderWindowMax                   int32
	traceCount, metricCount, logCount int32
}

func (c *ConfigResolver) StoragePath() string    { return c.storagePath }
func (c *ConfigResolver) Retention() string      { return c.retention }
func (c *ConfigResolver) MaxSize() string        { return c.maxSize }
func (c *ConfigResolver) RenderWindowMax() int32 { return c.renderWindowMax }
func (c *ConfigResolver) TraceCount() int32      { return c.traceCount }
func (c *ConfigResolver) MetricCount() int32     { return c.metricCount }
func (c *ConfigResolver) LogCount() int32        { return c.logCount }

// ConnectionResolver is the shared limit+1 pagination response for every
// signal connection. It avoids exact counts on list queries.
type ConnectionResolver[T any] struct {
	items       []T
	hasNextPage bool
	limit       int32
	endCursor   *string
}

func (c *ConnectionResolver[T]) Items() []T         { return c.items }
func (c *ConnectionResolver[T]) HasNextPage() bool  { return c.hasNextPage }
func (c *ConnectionResolver[T]) Limit() int32       { return c.limit }
func (c *ConnectionResolver[T]) EndCursor() *string { return c.endCursor }

// newConnection wraps a storage page into a ConnectionResolver, mapping each
// storage record into its per-type resolver via convert.
func newConnection[T, R any](items []T, hasNextPage bool, limit int32, endCursor *string, convert func(T) R) *ConnectionResolver[R] {
	out := make([]R, len(items))
	for i, v := range items {
		out[i] = convert(v)
	}
	return &ConnectionResolver[R]{
		items:       out,
		hasNextPage: hasNextPage,
		limit:       limit,
		endCursor:   endCursor,
	}
}

type pageCursor struct {
	Signal string `json:"signal"`
	Time   string `json:"time"`
	Tie    string `json:"tie,omitempty"`
	ID     string `json:"id"`
}

func encodeCursor(c pageCursor) *string {
	b, _ := json.Marshal(c)
	value := base64.RawURLEncoding.EncodeToString(b)
	return &value
}

func decodeCursor(raw *string, signal string) (*pageCursor, error) {
	if raw == nil || *raw == "" {
		return nil, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(*raw)
	if err != nil {
		return nil, fmt.Errorf("invalid %s cursor", signal)
	}
	var c pageCursor
	if err := json.Unmarshal(b, &c); err != nil || c.Signal != signal {
		return nil, fmt.Errorf("invalid %s cursor", signal)
	}
	return &c, nil
}

func cursorTime(value, signal string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}, fmt.Errorf("invalid %s cursor", signal)
	}
	return t, nil
}

func decodeLogCursor(raw *string) (*storage.LogCursor, error) {
	c, err := decodeCursor(raw, "logs")
	if err != nil || c == nil {
		return nil, err
	}
	ts, err := cursorTime(c.Time, "logs")
	if err != nil {
		return nil, err
	}
	id, err := uuid.Parse(c.ID)
	if err != nil {
		return nil, fmt.Errorf("invalid logs cursor")
	}
	return &storage.LogCursor{TS: ts, ID: id}, nil
}

func decodeTraceCursor(raw *string) (*storage.TraceCursor, error) {
	c, err := decodeCursor(raw, "traces")
	if err != nil || c == nil {
		return nil, err
	}
	start, err := cursorTime(c.Time, "traces")
	if err != nil {
		return nil, err
	}
	seen, err := cursorTime(c.Tie, "traces")
	if err != nil {
		return nil, err
	}
	return &storage.TraceCursor{StartTime: start, FirstSeen: seen, TraceID: c.ID}, nil
}

func decodeMetricCursor(raw *string) (*storage.MetricCursor, error) {
	c, err := decodeCursor(raw, "metrics")
	if err != nil || c == nil {
		return nil, err
	}
	seen, err := cursorTime(c.Time, "metrics")
	if err != nil {
		return nil, err
	}
	return &storage.MetricCursor{LastSeen: seen, ServiceName: c.Tie, MetricName: c.ID}, nil
}

func logEndCursor(items []storage.LogDetail) *string {
	if len(items) == 0 {
		return nil
	}
	v := items[len(items)-1]
	return encodeCursor(pageCursor{Signal: "logs", Time: v.TS.Format(time.RFC3339Nano), ID: v.ID.String()})
}

func traceEndCursor(items []storage.TraceSummary) *string {
	if len(items) == 0 {
		return nil
	}
	v := items[len(items)-1]
	return encodeCursor(pageCursor{Signal: "traces", Time: v.StartTime.Format(time.RFC3339Nano), Tie: v.FirstSeen.Format(time.RFC3339Nano), ID: v.TraceID})
}

func metricEndCursor(items []storage.MetricSummary) *string {
	if len(items) == 0 {
		return nil
	}
	v := items[len(items)-1]
	return encodeCursor(pageCursor{Signal: "metrics", Time: v.LastSeen.Format(time.RFC3339Nano), Tie: v.ServiceName, ID: v.MetricName})
}
