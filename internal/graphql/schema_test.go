package graphql_test

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"

	otelopgraphql "github.com/mashiro/otelop/internal/graphql"
	"github.com/mashiro/otelop/internal/storage"
)

// newTestStorage opens an in-memory storage.Storage (Path: "") for tests —
// same DuckDB engine as production, no file on disk, cleaned up automatically.
func newTestStorage(t *testing.T) *storage.Storage {
	t.Helper()
	s, err := storage.Open(context.Background(), storage.Options{})
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("storage.Close: %v", err)
		}
	})
	return s
}

func seedStorage(t *testing.T) *storage.Storage {
	t.Helper()
	s := newTestStorage(t)

	// Two traces, one with an error span.
	td := ptrace.NewTraces()
	rs := td.ResourceSpans().AppendEmpty()
	rs.Resource().Attributes().PutStr("service.name", "svc-a")
	ss := rs.ScopeSpans().AppendEmpty()

	now := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	// trace 1: ok
	sp1 := ss.Spans().AppendEmpty()
	sp1.SetTraceID(pcommon.TraceID([16]byte{1}))
	sp1.SetSpanID(pcommon.SpanID([8]byte{1}))
	sp1.SetName("root-1")
	sp1.SetStartTimestamp(pcommon.NewTimestampFromTime(now))
	sp1.SetEndTimestamp(pcommon.NewTimestampFromTime(now.Add(5 * time.Millisecond)))
	sp1.Status().SetCode(ptrace.StatusCodeOk)

	// trace 2: has error child
	sp2 := ss.Spans().AppendEmpty()
	sp2.SetTraceID(pcommon.TraceID([16]byte{2}))
	sp2.SetSpanID(pcommon.SpanID([8]byte{2}))
	sp2.SetName("root-2")
	sp2.SetStartTimestamp(pcommon.NewTimestampFromTime(now.Add(time.Millisecond)))
	sp2.SetEndTimestamp(pcommon.NewTimestampFromTime(now.Add(10 * time.Millisecond)))

	sp2child := ss.Spans().AppendEmpty()
	sp2child.SetTraceID(pcommon.TraceID([16]byte{2}))
	sp2child.SetSpanID(pcommon.SpanID([8]byte{3}))
	sp2child.SetParentSpanID(pcommon.SpanID([8]byte{2}))
	sp2child.SetName("db")
	sp2child.SetStartTimestamp(pcommon.NewTimestampFromTime(now.Add(2 * time.Millisecond)))
	sp2child.SetEndTimestamp(pcommon.NewTimestampFromTime(now.Add(4 * time.Millisecond)))
	sp2child.Status().SetCode(ptrace.StatusCodeError)
	sp2child.Status().SetMessage("db down")

	s.AddTraces(context.Background(), td)

	// A metric
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc-a")
	sm := rm.ScopeMetrics().AppendEmpty()
	m := sm.Metrics().AppendEmpty()
	m.SetName("cpu.usage")
	m.SetDescription("cpu percentage")
	m.SetUnit("1")
	g := m.SetEmptyGauge()
	for i := 0; i < 3; i++ {
		dp := g.DataPoints().AppendEmpty()
		dp.SetDoubleValue(float64(i) + 0.5)
		dp.SetTimestamp(pcommon.NewTimestampFromTime(now.Add(time.Duration(i) * time.Millisecond)))
	}
	s.AddMetrics(context.Background(), md)

	// Logs: 1 correlated with trace 2, 1 orphan
	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	rl.Resource().Attributes().PutStr("service.name", "svc-a")
	sl := rl.ScopeLogs().AppendEmpty()

	lr := sl.LogRecords().AppendEmpty()
	lr.Body().SetStr("db timeout")
	lr.SetTraceID(pcommon.TraceID([16]byte{2}))
	lr.SetTimestamp(pcommon.NewTimestampFromTime(now))
	lr.SetSeverityText("ERROR")
	lr.SetSeverityNumber(17)

	lr2 := sl.LogRecords().AppendEmpty()
	lr2.Body().SetStr("unrelated")
	lr2.SetTimestamp(pcommon.NewTimestampFromTime(now))

	s.AddLogs(context.Background(), ld)
	s.Sync()

	return s
}

// testRuntime returns a RuntimeInfo with a generous retention window so
// seedStorage's fixed 2026 timestamps always fall inside the default
// traces/metrics/logs query window regardless of when the test runs.
func testRuntime() otelopgraphql.RuntimeInfo {
	return otelopgraphql.RuntimeInfo{Retention: 100 * 365 * 24 * time.Hour}
}

func exec(t *testing.T, s *storage.Storage, query string, vars map[string]any) map[string]any {
	t.Helper()
	schema := otelopgraphql.MustNewSchema(s, testRuntime())
	resp := schema.Exec(context.Background(), query, "", vars)
	if len(resp.Errors) > 0 {
		t.Fatalf("graphql errors: %+v", resp.Errors)
	}
	var data map[string]any
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		t.Fatalf("unmarshal data: %v\nraw=%s", err, resp.Data)
	}
	return data
}

func TestSchemaParses(t *testing.T) {
	// Panic here would mean the schema.graphql and resolver surface are out of sync.
	otelopgraphql.MustNewSchema(newTestStorage(t), otelopgraphql.RuntimeInfo{})
}

func TestStatusQuery(t *testing.T) {
	s := seedStorage(t)
	started := time.Date(2026, 4, 13, 10, 0, 0, 0, time.UTC)
	runtime := testRuntime()
	runtime.Version = "v1.2.3"
	runtime.StartedAt = started
	runtime.HTTPAddr = ":4319"
	runtime.OTLPGRPCAddr = "0.0.0.0:4317"
	runtime.OTLPHTTPAddr = "0.0.0.0:4318"
	runtime.Exporters = []otelopgraphql.ExporterInfo{
		{Name: "primary", URL: "https://upstream.example.com:4317", Protocol: "grpc"},
		{Name: "backup", URL: "http://backup.example.com:4318", Protocol: "http"},
	}
	runtime.Debug = true
	runtime.LogLevel = "debug"
	runtime.StoragePath = "/tmp/otelop.duckdb"
	runtime.RetentionDisplay = "7d"
	runtime.MaxSizeDisplay = "4GB"
	runtime.RenderWindowMax = 250

	schema := otelopgraphql.MustNewSchema(s, runtime)
	resp := schema.Exec(context.Background(), `{
		status {
			version
			startedAt
			httpAddr
			otlpGrpcAddr
			otlpHttpAddr
			exporters { name url protocol }
			debug
			logLevel
			dbSizeBytes
			config { traceCount metricCount logCount storagePath retention maxSize renderWindowMax }
		}
	}`, "", nil)
	if len(resp.Errors) > 0 {
		t.Fatalf("graphql errors: %+v", resp.Errors)
	}
	var data map[string]any
	if err := json.Unmarshal(resp.Data, &data); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	st := data["status"].(map[string]any)
	if st["version"] != "v1.2.3" {
		t.Errorf("version = %v, want v1.2.3", st["version"])
	}
	if st["httpAddr"] != ":4319" {
		t.Errorf("httpAddr = %v", st["httpAddr"])
	}
	if st["otlpGrpcAddr"] != "0.0.0.0:4317" {
		t.Errorf("otlpGrpcAddr = %v", st["otlpGrpcAddr"])
	}
	wantExporters := []any{
		map[string]any{"name": "primary", "url": "https://upstream.example.com:4317", "protocol": "grpc"},
		map[string]any{"name": "backup", "url": "http://backup.example.com:4318", "protocol": "http"},
	}
	if !reflect.DeepEqual(st["exporters"], wantExporters) {
		t.Errorf("exporters = %#v, want %#v", st["exporters"], wantExporters)
	}
	if st["debug"] != true {
		t.Errorf("debug = %v", st["debug"])
	}
	if st["logLevel"] != "debug" {
		t.Errorf("logLevel = %v, want debug", st["logLevel"])
	}
	if _, ok := st["dbSizeBytes"].(float64); !ok {
		t.Errorf("dbSizeBytes = %v, want a number (0 for in-memory)", st["dbSizeBytes"])
	}
	cfg := st["config"].(map[string]any)
	if cfg["traceCount"].(float64) != 2 {
		t.Errorf("config.traceCount = %v, want 2", cfg["traceCount"])
	}
	if cfg["storagePath"] != "/tmp/otelop.duckdb" {
		t.Errorf("config.storagePath = %v", cfg["storagePath"])
	}
	if cfg["retention"] != "7d" {
		t.Errorf("config.retention = %v, want 7d", cfg["retention"])
	}
	if cfg["maxSize"] != "4GB" {
		t.Errorf("config.maxSize = %v, want 4GB", cfg["maxSize"])
	}
	if cfg["renderWindowMax"].(float64) != 250 {
		t.Errorf("config.renderWindowMax = %v, want 250", cfg["renderWindowMax"])
	}
}

func TestStatusQuery_Storage(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{
		status {
			storage {
				fileSizeBytes
				databaseSizeBytes
				totalBlocks
				maxSizeBytes
				memoryLimitBytes
				retentionMs
				sweepIntervalMs
				nextSweepAt
				oldestTimestamp
				newestTimestamp
				lastSweep { startedAt durationMs deletedRows maxSizeIterations error }
				tables { name rows }
			}
		}
	}`, nil)
	st := data["status"].(map[string]any)
	storageStatus := st["storage"].(map[string]any)

	if _, ok := storageStatus["fileSizeBytes"].(float64); !ok {
		t.Errorf("fileSizeBytes = %v, want a number", storageStatus["fileSizeBytes"])
	}
	if _, ok := storageStatus["databaseSizeBytes"].(float64); !ok {
		t.Errorf("databaseSizeBytes = %v, want a number", storageStatus["databaseSizeBytes"])
	}
	if storageStatus["maxSizeBytes"].(float64) <= 0 {
		t.Errorf("maxSizeBytes = %v, want > 0 (default ceiling)", storageStatus["maxSizeBytes"])
	}
	if storageStatus["memoryLimitBytes"].(float64) <= 0 {
		t.Errorf("memoryLimitBytes = %v, want > 0 (default ceiling)", storageStatus["memoryLimitBytes"])
	}
	if storageStatus["retentionMs"].(float64) <= 0 {
		t.Errorf("retentionMs = %v, want > 0 (default retention)", storageStatus["retentionMs"])
	}
	if storageStatus["sweepIntervalMs"].(float64) != float64(time.Hour.Milliseconds()) {
		t.Errorf("sweepIntervalMs = %v, want %v", storageStatus["sweepIntervalMs"], time.Hour.Milliseconds())
	}
	if storageStatus["nextSweepAt"] == nil {
		t.Errorf("nextSweepAt = nil, want a scheduled time")
	}
	if storageStatus["lastSweep"] != nil {
		t.Errorf("lastSweep = %v, want nil before any sweep runs", storageStatus["lastSweep"])
	}
	if storageStatus["oldestTimestamp"] == nil {
		t.Errorf("oldestTimestamp = nil, want set (data was ingested)")
	}
	if storageStatus["newestTimestamp"] == nil {
		t.Errorf("newestTimestamp = nil, want set (data was ingested)")
	}

	tables, ok := storageStatus["tables"].([]any)
	if !ok || len(tables) == 0 {
		t.Fatalf("tables = %v, want a non-empty list", storageStatus["tables"])
	}
	names := map[string]bool{}
	for _, tr := range tables {
		row := tr.(map[string]any)
		names[row["name"].(string)] = true
	}
	for _, want := range []string{"resources", "metric_series", "spans", "metric_points", "logs"} {
		if !names[want] {
			t.Errorf("tables missing %q, got %v", want, names)
		}
	}
}

func TestStatusQuery_Storage_LastSweep(t *testing.T) {
	s := seedStorage(t)
	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep: %v", err)
	}

	data := exec(t, s, `{ status { storage { lastSweep { deletedRows maxSizeIterations error } } } }`, nil)
	st := data["status"].(map[string]any)
	storageStatus := st["storage"].(map[string]any)
	lastSweep, ok := storageStatus["lastSweep"].(map[string]any)
	if !ok {
		t.Fatalf("lastSweep = %v, want a SweepResult after Sweep ran", storageStatus["lastSweep"])
	}
	if lastSweep["error"] != "" {
		t.Errorf("lastSweep.error = %v, want empty", lastSweep["error"])
	}
}

func TestConfig(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ config { storagePath retention maxSize renderWindowMax traceCount logCount } }`, nil)
	cfg := data["config"].(map[string]any)
	if cfg["traceCount"].(float64) != 2 {
		t.Errorf("traceCount = %v, want 2", cfg["traceCount"])
	}
	if cfg["logCount"].(float64) != 2 {
		t.Errorf("logCount = %v, want 2", cfg["logCount"])
	}
	// testRuntime() leaves RenderWindowMax at its zero value — resolver.go's
	// int32() conversion must still round-trip that, not fail/omit the field.
	if cfg["renderWindowMax"].(float64) != 0 {
		t.Errorf("renderWindowMax = %v, want 0 (unset in testRuntime)", cfg["renderWindowMax"])
	}
}

func TestTraces_FieldSelection(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ traces(limit: 10) { hasNextPage items { traceId serviceName hasError spanCount durationMs } } }`, nil)
	conn := data["traces"].(map[string]any)
	if conn["hasNextPage"].(bool) {
		t.Error("hasNextPage = true, want false")
	}
	items := conn["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("items len = %d, want 2", len(items))
	}
	// Trace #2 (newest first) has the error span.
	var sawError bool
	for _, it := range items {
		row := it.(map[string]any)
		if row["hasError"].(bool) {
			sawError = true
		}
	}
	if !sawError {
		t.Errorf("expected at least one trace with hasError=true")
	}
}

func TestTraces_CursorPagination(t *testing.T) {
	s := seedStorage(t)
	first := exec(t, s, `{ traces(limit: 1) { items { traceId } hasNextPage endCursor } }`, nil)["traces"].(map[string]any)
	if !first["hasNextPage"].(bool) || first["endCursor"] == nil {
		t.Fatalf("first page = %v, want a next-page cursor", first)
	}
	firstID := first["items"].([]any)[0].(map[string]any)["traceId"]

	second := exec(t, s, `query($after: String!) { traces(limit: 1, after: $after) { items { traceId } hasNextPage } }`, map[string]any{
		"after": first["endCursor"],
	})["traces"].(map[string]any)
	items := second["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["traceId"] == firstID {
		t.Fatalf("second page = %v, want the other trace", second)
	}
	if second["hasNextPage"].(bool) {
		t.Fatal("second page unexpectedly has another page")
	}
}

func TestTraces_TimeRangeArgs_ExcludeOutOfWindow(t *testing.T) {
	s := seedStorage(t)
	// A window entirely before the seeded data must return zero traces.
	data := exec(t, s, `query($from: Time!, $to: Time!) { traces(from: $from, to: $to) { items { traceId } hasNextPage } }`, map[string]any{
		"from": "2000-01-01T00:00:00Z",
		"to":   "2000-01-02T00:00:00Z",
	})
	conn := data["traces"].(map[string]any)
	if len(conn["items"].([]any)) != 0 || conn["hasNextPage"].(bool) {
		t.Errorf("out-of-window traces = %v", conn)
	}
}

func TestTrace_CorrelationJoin(t *testing.T) {
	s := seedStorage(t)
	// Root of trace 2 has traceId 02000000000000000000000000000000.
	traceID := "02000000000000000000000000000000"
	data := exec(t, s, `query($id: ID!) { trace(traceId: $id) { traceId spanCount logs { body } } }`, map[string]any{"id": traceID})
	trace := data["trace"].(map[string]any)
	if trace["traceId"] != traceID {
		t.Errorf("traceId = %v, want %s", trace["traceId"], traceID)
	}
	logs := trace["logs"].([]any)
	if len(logs) != 1 {
		t.Fatalf("logs len = %d, want 1 (the correlated one)", len(logs))
	}
	if logs[0].(map[string]any)["body"] != "db timeout" {
		t.Errorf("correlated log body = %v, want 'db timeout'", logs[0])
	}
}

func TestTrace_Missing(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ trace(traceId: "deadbeef") { traceId } }`, nil)
	if data["trace"] != nil {
		t.Errorf("trace = %v, want nil", data["trace"])
	}
}

func TestLogs_TraceIDFilter(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ logs(traceId: "02000000000000000000000000000000") { hasNextPage items { body } } }`, nil)
	conn := data["logs"].(map[string]any)
	if conn["hasNextPage"].(bool) {
		t.Error("hasNextPage = true, want false")
	}
}

// TestLogs_SearchArgFiltersAndPagination is the GraphQL-level
// passthrough check for issue #161's `search` arg on the logs query — field
// semantics are covered exhaustively at the storage layer
// (query_log_search_test.go); this confirms the resolver forwards the arg.
func TestLogs_SearchArgFiltersAndPagination(t *testing.T) {
	s := seedStorage(t)

	data := exec(t, s, `{ logs(search: "timeout") { hasNextPage items { body } } }`, nil)
	conn := data["logs"].(map[string]any)
	if conn["hasNextPage"].(bool) {
		t.Error("hasNextPage = true, want false")
	}
	items := conn["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["body"] != "db timeout" {
		t.Errorf("items = %v, want [\"db timeout\"]", items)
	}

	data = exec(t, s, `{ logs(search: "no-such-log") { hasNextPage items { id } } }`, nil)
	empty := data["logs"].(map[string]any)
	if empty["hasNextPage"].(bool) || len(empty["items"].([]any)) != 0 {
		t.Errorf("no-match connection = %v", empty)
	}

	// traceId is an independent filter and composes with search.
	data = exec(t, s, `{ logs(traceId: "02000000000000000000000000000000", search: "no-such-log") { hasNextPage items { id } } }`, nil)
	byTrace := data["logs"].(map[string]any)
	if byTrace["hasNextPage"].(bool) || len(byTrace["items"].([]any)) != 0 {
		t.Errorf("traceId + search connection = %v, want no items", byTrace)
	}
}

func TestMetrics_PointCountWithoutFetchingPoints(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ metrics { items { name type pointCount resource } } }`, nil)
	items := data["metrics"].(map[string]any)["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("metrics len = %d, want 1", len(items))
	}
	m := items[0].(map[string]any)
	if m["name"] != "cpu.usage" {
		t.Errorf("name = %v", m["name"])
	}
	if m["pointCount"].(float64) != 3 {
		t.Errorf("pointCount = %v, want 3", m["pointCount"])
	}
	if _, hasDP := m["dataPoints"]; hasDP {
		t.Errorf("dataPoints should not be returned when not selected")
	}
	resource := m["resource"].(map[string]any)
	if resource["service.name"] != "svc-a" {
		t.Errorf("resource = %v, want the metric's full resource attributes", resource)
	}
}

// buildCumulativeSumMetric mirrors internal/storage's test-only
// buildCumulativeSum (unexported there, so duplicated here rather than
// exported purely for a test) — a single monotonic cumulative Sum
// observation for the given (service, metric name) at ts.
func buildCumulativeSumMetric(name, service string, v float64, ts time.Time) pmetric.Metrics {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", service)
	sm := rm.ScopeMetrics().AppendEmpty()
	m := sm.Metrics().AppendEmpty()
	m.SetName(name)
	sum := m.SetEmptySum()
	sum.SetIsMonotonic(true)
	sum.SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	dp := sum.DataPoints().AppendEmpty()
	dp.SetDoubleValue(v)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	return md
}

func buildDeltaSumMetric(name, service string, v float64, ts time.Time) pmetric.Metrics {
	md := buildCumulativeSumMetric(name, service, v, ts)
	md.ResourceMetrics().At(0).ScopeMetrics().At(0).Metrics().At(0).Sum().SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
	return md
}

func buildCumulativeSumMetricWithAttribute(name, service, key, value string, v float64, ts time.Time) pmetric.Metrics {
	md := buildCumulativeSumMetric(name, service, v, ts)
	md.ResourceMetrics().At(0).ScopeMetrics().At(0).Metrics().At(0).Sum().DataPoints().At(0).Attributes().PutStr(key, value)
	return md
}

// TestMetric_LatestValueWithoutFetchingPoints is the GraphQL-level companion
// to TestMetrics_PointCountWithoutFetchingPoints: latestValue must resolve
// without the query selecting dataPoints (issue #162's whole point).
func TestMetric_LatestValueWithoutFetchingPoints(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{ metrics { items { name latestValue } } }`, nil)
	items := data["metrics"].(map[string]any)["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("metrics len = %d, want 1", len(items))
	}
	m := items[0].(map[string]any)
	// seedStorage's cpu.usage is a Gauge (passthrough, no baseline to drop);
	// its last written point is 2.5 (i=2 => float64(i)+0.5).
	if v, ok := m["latestValue"].(float64); !ok || v != 2.5 {
		t.Errorf("latestValue = %v, want 2.5", m["latestValue"])
	}
	if _, hasDP := m["dataPoints"]; hasDP {
		t.Errorf("dataPoints should not be returned when not selected")
	}
}

func TestMetricPoints_ReturnsDerivedPointsForOneGroup(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildCumulativeSumMetric("requests.total", "svc-mp", 100, t0))
	s.AddMetrics(ctx, buildCumulativeSumMetric("requests.total", "svc-mp", 150, t0.Add(time.Second)))
	// A second, unrelated metric name in the same service — must not appear.
	s.AddMetrics(ctx, buildCumulativeSumMetric("other.metric", "svc-mp", 1, t0))
	s.Sync()

	data := exec(t, s, `
		query($from: Time!) {
			metricPoints(serviceName: "svc-mp", name: "requests.total", from: $from) {
				seriesKey
				value
				cumulative
			}
		}
	`, map[string]any{"from": t0.Add(-time.Minute).Format(time.RFC3339)})

	points := data["metricPoints"].([]any)
	// The baseline observation (first point, no prior value to derive a
	// delta against) is filtered out — same NULL-baseline rule
	// metrics.dataPoints applies — so only the second, derived point remains.
	if len(points) != 1 {
		t.Fatalf("metricPoints len = %d, want 1 (baseline dropped)", len(points))
	}
	p := points[0].(map[string]any)
	if p["seriesKey"] == "" {
		t.Errorf("seriesKey must be non-empty")
	}
	if p["value"].(float64) != 50 {
		t.Errorf("value = %v, want 50 (150-100)", p["value"])
	}
	if p["cumulative"].(float64) != 150 {
		t.Errorf("cumulative = %v, want 150", p["cumulative"])
	}
}

// TestMetricPoints_RespectsFromTo verifies the query uses the immediately
// preceding counter point to derive the first in-window delta without
// returning that out-of-window predecessor.
func TestMetricPoints_RespectsFromTo(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-mp2", 1, t0))
	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-mp2", 2, t0.Add(time.Hour)))
	s.Sync()

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metricPoints(serviceName: "svc-mp2", name: "m", from: $from, to: $to) { value }
		}
	`, map[string]any{
		"from": t0.Add(30 * time.Minute).Format(time.RFC3339),
		"to":   t0.Add(90 * time.Minute).Format(time.RFC3339),
	})

	points := data["metricPoints"].([]any)
	if len(points) != 1 {
		t.Fatalf("metricPoints len = %d, want 1 derived in-window point", len(points))
	}
	if value := points[0].(map[string]any)["value"].(float64); value != 1 {
		t.Fatalf("metricPoints value = %v, want 1 (2-1 from predecessor)", value)
	}
}

func TestMetricPointCountMatchesDataPointsInHistoricalWindow(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-count", 100, t0))
	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-count", 150, t0.Add(time.Hour)))
	s.Sync()
	if _, err := s.DB().ExecContext(ctx,
		`UPDATE metric_series SET first_seen = ?, last_seen = ? WHERE service_name = 'svc-count' AND metric_name = 'm'`,
		t0, t0.Add(time.Hour),
	); err != nil {
		t.Fatalf("set metric series lifetime: %v", err)
	}

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metrics(from: $from, to: $to) {
				items { name pointCount dataPoints { value } }
			}
		}
	`, map[string]any{
		"from": t0.Add(30 * time.Minute).Format(time.RFC3339),
		"to":   t0.Add(90 * time.Minute).Format(time.RFC3339),
	})

	items := data["metrics"].(map[string]any)["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("metrics len = %d, want 1", len(items))
	}
	metric := items[0].(map[string]any)
	points := metric["dataPoints"].([]any)
	if metric["pointCount"].(float64) != float64(len(points)) || len(points) != 1 {
		t.Fatalf("pointCount = %v, dataPoints len = %d, want both 1", metric["pointCount"], len(points))
	}
	if value := points[0].(map[string]any)["value"].(float64); value != 50 {
		t.Fatalf("dataPoints[0].value = %v, want 50", value)
	}
}

func TestMetricPointCountMatchesDataPointsWhenOnlyOneSeriesHasPredecessor(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildCumulativeSumMetricWithAttribute("m", "svc-count-series", "instance", "a", 100, t0))
	s.AddMetrics(ctx, buildCumulativeSumMetricWithAttribute("m", "svc-count-series", "instance", "a", 150, t0.Add(time.Hour)))
	s.AddMetrics(ctx, buildCumulativeSumMetricWithAttribute("m", "svc-count-series", "instance", "b", 200, t0.Add(time.Hour)))
	s.Sync()
	if _, err := s.DB().ExecContext(ctx,
		`UPDATE metric_series SET first_seen = ?, last_seen = ? WHERE service_name = 'svc-count-series' AND metric_name = 'm'`,
		t0, t0.Add(time.Hour),
	); err != nil {
		t.Fatalf("set metric series lifetime: %v", err)
	}

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metrics(from: $from, to: $to) {
				items { pointCount dataPoints { value attributes } }
			}
		}
	`, map[string]any{
		"from": t0.Add(30 * time.Minute).Format(time.RFC3339),
		"to":   t0.Add(90 * time.Minute).Format(time.RFC3339),
	})

	items := data["metrics"].(map[string]any)["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("metrics len = %d, want 1", len(items))
	}
	metric := items[0].(map[string]any)
	points := metric["dataPoints"].([]any)
	if metric["pointCount"].(float64) != float64(len(points)) || len(points) != 1 {
		t.Fatalf("pointCount = %v, dataPoints len = %d, want both 1", metric["pointCount"], len(points))
	}
	point := points[0].(map[string]any)
	if point["value"].(float64) != 50 || point["attributes"].(map[string]any)["instance"] != "a" {
		t.Fatalf("dataPoints[0] = %+v, want instance a with value 50", point)
	}
}

func TestMetricPointsDeltaCumulativeStartsAtQueryWindow(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildDeltaSumMetric("m", "svc-delta-window", 5, t0))
	s.AddMetrics(ctx, buildDeltaSumMetric("m", "svc-delta-window", 3, t0.Add(time.Hour)))
	s.AddMetrics(ctx, buildDeltaSumMetric("m", "svc-delta-window", 2, t0.Add(2*time.Hour)))
	s.Sync()

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metricPoints(serviceName: "svc-delta-window", name: "m", from: $from, to: $to) {
				value cumulative
			}
		}
	`, map[string]any{
		"from": t0.Add(30 * time.Minute).Format(time.RFC3339),
		"to":   t0.Add(3 * time.Hour).Format(time.RFC3339),
	})

	points := data["metricPoints"].([]any)
	if len(points) != 2 {
		t.Fatalf("metricPoints len = %d, want 2", len(points))
	}
	for i, want := range []struct {
		value      float64
		cumulative float64
	}{{3, 3}, {2, 5}} {
		point := points[i].(map[string]any)
		if point["value"].(float64) != want.value || point["cumulative"].(float64) != want.cumulative {
			t.Errorf("point %d = value %v cumulative %v, want value %v cumulative %v",
				i, point["value"], point["cumulative"], want.value, want.cumulative)
		}
	}
}

func TestMetricPointsWindowIsFromInclusiveToExclusive(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-boundary", 100, t0))
	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-boundary", 150, t0.Add(time.Hour)))
	s.AddMetrics(ctx, buildCumulativeSumMetric("m", "svc-boundary", 225, t0.Add(2*time.Hour)))
	s.Sync()

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metricPoints(serviceName: "svc-boundary", name: "m", from: $from, to: $to) {
				timestamp value
			}
		}
	`, map[string]any{
		"from": t0.Add(time.Hour).Format(time.RFC3339),
		"to":   t0.Add(2 * time.Hour).Format(time.RFC3339),
	})

	points := data["metricPoints"].([]any)
	if len(points) != 1 {
		t.Fatalf("metricPoints len = %d, want only the point exactly at from", len(points))
	}
	point := points[0].(map[string]any)
	if point["timestamp"] != t0.Add(time.Hour).Format(time.RFC3339Nano) || point["value"].(float64) != 50 {
		t.Fatalf("metricPoints[0] = %+v, want from-boundary point with derived value 50", point)
	}
}

func TestLogEdges_TraceAndSpan(t *testing.T) {
	s := seedStorage(t)
	// The correlated log was attached to trace 02 but with no SpanID in
	// seedStorage, so log.trace should resolve but log.span should be null.
	data := exec(t, s, `{
		logs(traceId: "02000000000000000000000000000000") {
			items {
				body
				trace { traceId hasError }
				span { spanId }
			}
		}
	}`, nil)
	items := data["logs"].(map[string]any)["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("logs len = %d, want 1", len(items))
	}
	row := items[0].(map[string]any)
	trace := row["trace"].(map[string]any)
	if trace["traceId"] != "02000000000000000000000000000000" {
		t.Errorf("log.trace.traceId = %v", trace["traceId"])
	}
	if trace["hasError"].(bool) != true {
		t.Errorf("expected log.trace.hasError=true")
	}
	if row["span"] != nil {
		t.Errorf("log.span = %v, want nil (seedStorage did not set a spanId on the log)", row["span"])
	}
}

func TestLogEdge_TraceNullWhenMissing(t *testing.T) {
	s := newTestStorage(t)
	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	sl := rl.ScopeLogs().AppendEmpty()
	lr := sl.LogRecords().AppendEmpty()
	lr.SetTraceID(pcommon.TraceID([16]byte{9}))
	lr.Body().SetStr("orphan")
	lr.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))
	s.AddLogs(context.Background(), ld)
	s.Sync()

	data := exec(t, s, `{ logs { items { body trace { traceId } } } }`, nil)
	items := data["logs"].(map[string]any)["items"].([]any)
	row := items[0].(map[string]any)
	if row["trace"] != nil {
		t.Errorf("log.trace = %v, want nil for missing trace", row["trace"])
	}
}

func TestSpanEdges_TraceAndParent(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `{
		trace(traceId: "02000000000000000000000000000000") {
			spans {
				spanId
				parentSpanId
				trace { traceId }
				parent { spanId name }
			}
		}
	}`, nil)
	spans := data["trace"].(map[string]any)["spans"].([]any)
	if len(spans) != 2 {
		t.Fatalf("spans len = %d, want 2", len(spans))
	}
	var foundChildWithParent bool
	for _, sp := range spans {
		row := sp.(map[string]any)
		if row["trace"].(map[string]any)["traceId"] != "02000000000000000000000000000000" {
			t.Errorf("span.trace.traceId = %v", row["trace"])
		}
		if row["parentSpanId"] != "" && row["parent"] != nil {
			parent := row["parent"].(map[string]any)
			if parent["name"] == "root-2" {
				foundChildWithParent = true
			}
		}
	}
	if !foundChildWithParent {
		t.Errorf("expected child span to resolve parent to root-2")
	}
}

// TestMetricAggregate_SumsAcrossFacetGroup is the GraphQL-level regression
// test for the zigzag bug: two attribute-series sharing a facet value
// (region=A) but differing on another attribute (worker) must sum into one
// value per bucket when queried through metricAggregate, not surface as two
// interleaved raw points.
func TestMetricAggregate_SumsAcrossFacetGroup(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	build := func(v float64, region, worker string) pmetric.Metrics {
		md := pmetric.NewMetrics()
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("service.name", "svc-agg")
		sm := rm.ScopeMetrics().AppendEmpty()
		m := sm.Metrics().AppendEmpty()
		m.SetName("reqs")
		sum := m.SetEmptySum()
		sum.SetIsMonotonic(true)
		sum.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
		dp := sum.DataPoints().AppendEmpty()
		dp.SetDoubleValue(v)
		dp.SetTimestamp(pcommon.NewTimestampFromTime(t0))
		dp.Attributes().PutStr("region", region)
		dp.Attributes().PutStr("worker", worker)
		return md
	}
	s.AddMetrics(ctx, build(5, "A", "1"))
	s.AddMetrics(ctx, build(3, "A", "2"))
	s.AddMetrics(ctx, build(9, "B", "1"))
	s.Sync()

	data := exec(t, s, `
		query($from: Time!) {
			metricAggregate(serviceName: "svc-agg", name: "reqs", groupBy: ["region"], bucketSeconds: 60, from: $from) {
				groupValues
				points { value count sum min max }
			}
		}
	`, map[string]any{"from": t0.Add(-time.Hour).Format(time.RFC3339)})

	series := data["metricAggregate"].([]any)
	if len(series) != 2 {
		t.Fatalf("expected 2 groups (region A and B), got %d: %+v", len(series), series)
	}

	byGroup := map[string][]any{}
	for _, raw := range series {
		g := raw.(map[string]any)
		values := g["groupValues"].([]any)
		byGroup[values[0].(string)] = g["points"].([]any)
	}

	pointsA, ok := byGroup["A"]
	if !ok || len(pointsA) != 1 {
		t.Fatalf("group A points = %+v, want exactly 1", pointsA)
	}
	if v := pointsA[0].(map[string]any)["value"].(float64); v != 8 {
		t.Errorf("group A value = %v, want 8 (5+3, summed not zigzagged)", v)
	}

	pointsB, ok := byGroup["B"]
	if !ok || len(pointsB) != 1 {
		t.Fatalf("group B points = %+v, want exactly 1", pointsB)
	}
	if v := pointsB[0].(map[string]any)["value"].(float64); v != 9 {
		t.Errorf("group B value = %v, want 9 (single series, passthrough)", v)
	}
}

// TestMetricAggregate_AutoBucketsWhenBucketSecondsOmitted verifies the
// GraphQL layer plumbs a wholly-omitted bucketSeconds through as storage's
// auto-bucket sentinel (0), rather than erroring on a required-Int argument
// or defaulting to some fixed value here.
func TestMetricAggregate_AutoBucketsWhenBucketSecondsOmitted(t *testing.T) {
	s := newTestStorage(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)

	build := func(v float64, ts time.Time) pmetric.Metrics {
		md := pmetric.NewMetrics()
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("service.name", "svc-agg-auto")
		sm := rm.ScopeMetrics().AppendEmpty()
		m := sm.Metrics().AppendEmpty()
		m.SetName("reqs")
		sum := m.SetEmptySum()
		sum.SetIsMonotonic(true)
		sum.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
		dp := sum.DataPoints().AppendEmpty()
		dp.SetDoubleValue(v)
		dp.SetTimestamp(pcommon.NewTimestampFromTime(ts))
		dp.Attributes().PutStr("region", "A")
		return md
	}
	for i := range 90 {
		s.AddMetrics(ctx, build(float64(i), t0.Add(time.Duration(i)*60*time.Second)))
	}
	s.Sync()

	data := exec(t, s, `
		query($from: Time!) {
			metricAggregate(serviceName: "svc-agg-auto", name: "reqs", groupBy: ["region"], from: $from) {
				groupValues
				points { value }
			}
		}
	`, map[string]any{"from": t0.Add(-7 * 24 * time.Hour).Format(time.RFC3339)})

	series := data["metricAggregate"].([]any)
	if len(series) != 1 {
		t.Fatalf("expected 1 group, got %d: %+v", len(series), series)
	}
	points := series[0].(map[string]any)["points"].([]any)
	if n := len(points); n <= 40 {
		t.Fatalf("expected > 40 auto-bucketed points, got %d", n)
	}
}

func TestMetricAggregate_EmptyGroupByIsOneSeries(t *testing.T) {
	s := seedStorage(t)
	data := exec(t, s, `
		{ metricAggregate(serviceName: "svc-a", name: "cpu.usage", groupBy: [], bucketSeconds: 60) {
			groupValues
			points { value }
		} }
	`, nil)
	series, _ := data["metricAggregate"].([]any)
	if len(series) != 1 {
		t.Fatalf("metricAggregate = %v, want one whole-metric series", data["metricAggregate"])
	}
	if values := series[0].(map[string]any)["groupValues"].([]any); len(values) != 0 {
		t.Fatalf("groupValues = %v, want none", values)
	}
}

func TestMetricDistributionStats_GroupsByRequestedAttributes(t *testing.T) {
	s := newTestStorage(t)
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc-a")
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName("request.duration")
	histogram := metric.SetEmptyHistogram()
	histogram.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
	for i, model := range []string{"haiku", "opus"} {
		point := histogram.DataPoints().AppendEmpty()
		point.Attributes().PutStr("model", model)
		point.SetTimestamp(pcommon.NewTimestampFromTime(t0))
		point.SetCount(uint64(i + 1))
		point.SetSum(float64((i + 1) * 10))
		point.SetMin(1)
		point.SetMax(20)
		point.ExplicitBounds().FromRaw([]float64{10})
		point.BucketCounts().FromRaw([]uint64{uint64(i + 1), 0})
	}
	s.AddMetrics(context.Background(), md)
	s.Sync()

	data := exec(t, s, `
		query($from: Time!, $to: Time!) {
			metricDistributionStats(
				serviceName: "svc-a"
				name: "request.duration"
				groupBy: ["model"]
				from: $from
				to: $to
			) { groupValues count mean }
		}
	`, map[string]any{
		"from": t0.Add(-time.Second).Format(time.RFC3339),
		"to":   t0.Add(time.Second).Format(time.RFC3339),
	})

	series := data["metricDistributionStats"].([]any)
	if len(series) != 2 {
		t.Fatalf("distribution groups = %+v, want haiku and opus", series)
	}
	first := series[0].(map[string]any)
	if values := first["groupValues"].([]any); len(values) != 1 || values[0] != "haiku" {
		t.Fatalf("first distribution group = %+v, want haiku", first)
	}
}

func TestClearMutation(t *testing.T) {
	s := seedStorage(t)
	exec(t, s, `mutation { clearSignals }`, nil)
	traces, metrics, logs, err := s.Counts(context.Background())
	if err != nil {
		t.Fatalf("Counts: %v", err)
	}
	if traces != 0 || metrics != 0 || logs != 0 {
		t.Errorf("after clear: %d/%d/%d, want 0/0/0", traces, metrics, logs)
	}
}

func TestServices(t *testing.T) {
	s := seedStorage(t)
	query := `query($from: Time, $to: Time) {
		signalCounts(from: $from, to: $to) { traceCount logCount metricCount }
		services(from: $from, to: $to) { name sdkLanguage traceCount logCount metricCount lastSeen }
	}`
	lastSeen := time.Date(2026, 4, 11, 12, 0, 0, 10_000_000, time.UTC).Format(time.RFC3339Nano)
	data := exec(t, s, query, nil)
	want := []any{map[string]any{
		"name": "svc-a", "sdkLanguage": nil, "traceCount": float64(2), "logCount": float64(2),
		"metricCount": float64(1), "lastSeen": lastSeen,
	}}
	if !reflect.DeepEqual(data["signalCounts"], map[string]any{"traceCount": float64(2), "logCount": float64(2), "metricCount": float64(1)}) {
		t.Fatalf("signalCounts = %v", data["signalCounts"])
	}
	if !reflect.DeepEqual(data["services"], want) {
		t.Fatalf("services = %v, want %v", data["services"], want)
	}

	// A window before every signal keeps the service listed with zero counts.
	data = exec(t, s, query, map[string]any{"from": "2000-01-01T00:00:00Z", "to": "2000-01-02T00:00:00Z"})
	want[0].(map[string]any)["traceCount"] = float64(0)
	want[0].(map[string]any)["logCount"] = float64(0)
	want[0].(map[string]any)["metricCount"] = float64(0)
	if !reflect.DeepEqual(data["signalCounts"], map[string]any{"traceCount": float64(0), "logCount": float64(0), "metricCount": float64(0)}) {
		t.Fatalf("signalCounts = %v", data["signalCounts"])
	}
	if !reflect.DeepEqual(data["services"], want) {
		t.Fatalf("services in empty window = %v, want %v", data["services"], want)
	}
}

func TestMetricAggregateAndDistributionStats_SearchAndPercentiles(t *testing.T) {
	s := newTestStorage(t)
	t0 := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)
	for _, env := range []struct {
		name   string
		counts []uint64
	}{{"prod", []uint64{4, 0}}, {"staging", []uint64{0, 6}}} {
		md := pmetric.NewMetrics()
		rm := md.ResourceMetrics().AppendEmpty()
		rm.Resource().Attributes().PutStr("service.name", "svc-a")
		rm.Resource().Attributes().PutStr("deployment.environment.name", env.name)
		metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
		metric.SetName("request.duration")
		histogram := metric.SetEmptyHistogram()
		histogram.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
		point := histogram.DataPoints().AppendEmpty()
		point.SetTimestamp(pcommon.NewTimestampFromTime(t0))
		point.SetCount(env.counts[0] + env.counts[1])
		point.SetSum(1)
		point.SetMin(0)
		point.SetMax(20)
		point.ExplicitBounds().FromRaw([]float64{10})
		point.BucketCounts().FromRaw(env.counts)
		s.AddMetrics(context.Background(), md)
	}
	s.AddMetrics(context.Background(), buildGaugeMetric("svc-a", "cpu.usage", t0))
	s.Sync()

	vars := map[string]any{
		"from":   t0.Add(-time.Minute).Format(time.RFC3339),
		"to":     t0.Add(time.Minute).Format(time.RFC3339),
		"search": "resource.deployment.environment.name:prod",
	}
	data := exec(t, s, `
		query($from: Time!, $to: Time!, $search: String) {
			histogram: metricAggregate(serviceName: "svc-a", name: "request.duration", groupBy: ["route"], bucketSeconds: 60, from: $from, to: $to, search: $search) {
				points { count p50 p95 p99 }
			}
			gauge: metricAggregate(serviceName: "svc-a", name: "cpu.usage", groupBy: ["route"], bucketSeconds: 60, from: $from, to: $to) {
				points { p50 p95 p99 }
			}
			stats: metricDistributionStats(serviceName: "svc-a", name: "request.duration", groupBy: [], from: $from, to: $to, search: $search) {
				count p50
			}
		}
	`, vars)

	point := data["histogram"].([]any)[0].(map[string]any)["points"].([]any)[0].(map[string]any)
	if point["count"] != float64(4) || point["p50"] != float64(5) {
		t.Fatalf("prod-scoped histogram point = %+v, want count 4 and p50 5", point)
	}
	if p99, ok := point["p99"].(float64); !ok || p99 > 10 {
		t.Fatalf("prod-scoped p99 = %v, want within the prod-only [0, 10] bucket", point["p99"])
	}
	gauge := data["gauge"].([]any)[0].(map[string]any)["points"].([]any)[0].(map[string]any)
	if gauge["p50"] != nil || gauge["p95"] != nil || gauge["p99"] != nil {
		t.Fatalf("gauge percentiles = %+v, want null", gauge)
	}
	stats := data["stats"].([]any)
	if len(stats) != 1 || stats[0].(map[string]any)["count"] != float64(4) || stats[0].(map[string]any)["p50"] != float64(5) {
		t.Fatalf("prod-scoped distribution stats = %+v, want count 4 and p50 5", stats)
	}
}

func buildGaugeMetric(service, name string, ts time.Time) pmetric.Metrics {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", service)
	metric := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	metric.SetName(name)
	point := metric.SetEmptyGauge().DataPoints().AppendEmpty()
	point.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	point.SetDoubleValue(1)
	return md
}

func TestMetrics_SumTemporalityAndMonotonicity(t *testing.T) {
	s := newTestStorage(t)
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc-a")
	metrics := rm.ScopeMetrics().AppendEmpty().Metrics()
	sum := metrics.AppendEmpty()
	sum.SetName("goroutines")
	sum.SetEmptySum().SetAggregationTemporality(pmetric.AggregationTemporalityCumulative)
	sum.Sum().DataPoints().AppendEmpty().SetIntValue(5)
	gauge := metrics.AppendEmpty()
	gauge.SetName("temperature")
	gauge.SetEmptyGauge().DataPoints().AppendEmpty().SetDoubleValue(1)
	s.AddMetrics(context.Background(), md)
	s.Sync()

	data := exec(t, s, `{ metrics(limit: 0) { items { name temporality isMonotonic } } }`, nil)
	got := map[string][2]any{}
	for _, item := range data["metrics"].(map[string]any)["items"].([]any) {
		m := item.(map[string]any)
		got[m["name"].(string)] = [2]any{m["temporality"], m["isMonotonic"]}
	}
	if got["goroutines"] != [2]any{"cumulative", false} {
		t.Errorf("goroutines = %v, want cumulative/false", got["goroutines"])
	}
	if got["temperature"] != [2]any{nil, nil} {
		t.Errorf("temperature = %v, want null/null for a Gauge", got["temperature"])
	}
}

func seedServiceMap(t *testing.T) *storage.Storage {
	t.Helper()
	// Read a minute on, when the spans' callees have had time to arrive.
	s, err := storage.Open(context.Background(), storage.Options{Now: func() time.Time { return time.Now().Add(time.Minute) }})
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("storage.Close: %v", err)
		}
	})
	start := time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)
	td := ptrace.NewTraces()
	add := func(service string, id, parent byte, name string, kind ptrace.SpanKind, attrs map[string]string) {
		rs := td.ResourceSpans().AppendEmpty()
		rs.Resource().Attributes().PutStr("service.name", service)
		span := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
		span.SetTraceID(pcommon.TraceID([16]byte{7}))
		span.SetSpanID(pcommon.SpanID([8]byte{id}))
		if parent != 0 {
			span.SetParentSpanID(pcommon.SpanID([8]byte{parent}))
		}
		span.SetName(name)
		span.SetKind(kind)
		span.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		span.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(4 * time.Millisecond)))
		for key, value := range attrs {
			span.Attributes().PutStr(key, value)
		}
	}
	add("frontend", 1, 0, "POST /charge", ptrace.SpanKindClient, nil)
	add("checkout", 2, 1, "POST /charge", ptrace.SpanKindServer, nil)
	add("checkout", 3, 2, `SELECT "orders"`, ptrace.SpanKindClient, map[string]string{"db.system.name": "postgresql", "db.namespace": "shop"})
	add("checkout", 4, 2, "INSERT", ptrace.SpanKindClient, map[string]string{"db.system.name": "postgresql", "db.namespace": "shop"})
	add("checkout", 5, 2, "INSERT", ptrace.SpanKindClient, map[string]string{"db.system.name": "postgresql", "db.namespace": "shop"})
	s.AddTraces(context.Background(), td)
	s.Sync()
	return s
}

const serviceMapFields = `
	source async calls errors p50Ms p95Ms p99Ms operationCount
	target { kind name attributes }
	operations(first: 1) { name spanService spanKind calls errors p50Ms p95Ms p99Ms traceSearch }
`

func TestServiceMap(t *testing.T) {
	s := seedServiceMap(t)
	stats := func(calls float64) map[string]any {
		return map[string]any{"calls": calls, "errors": float64(0), "p50Ms": float64(4), "p95Ms": float64(4), "p99Ms": float64(4)}
	}
	with := func(base map[string]any, extra map[string]any) map[string]any {
		for key, value := range extra {
			base[key] = value
		}
		return base
	}
	database := with(stats(3), map[string]any{
		"source": "checkout", "async": false, "operationCount": float64(2),
		"target": map[string]any{"kind": "DATABASE", "name": "postgresql",
			"attributes": map[string]any{"db.system.name": "postgresql", "db.namespace": "shop"}},
		// Paged to the most-called operation; operationCount still reports both.
		"operations": []any{with(stats(2), map[string]any{
			"name": "INSERT", "spanService": "checkout", "spanKind": "Client",
			"traceSearch": `service_name:"checkout" kind:"Client" name:"INSERT" attributes.db.system.name:"postgresql" attributes.db.namespace:"shop"`,
		})},
	})
	service := with(stats(1), map[string]any{
		"source": "frontend", "async": false, "operationCount": float64(1),
		"target": map[string]any{"kind": "SERVICE", "name": "checkout", "attributes": map[string]any{}},
		"operations": []any{with(stats(1), map[string]any{
			"name": "POST /charge", "spanService": "frontend", "spanKind": "Client",
			"traceSearch": `service_name:"frontend" kind:"Client" name:"POST /charge"`,
		})},
	})

	data := exec(t, s, `{ serviceMap {`+serviceMapFields+`} }`, nil)
	if want := []any{database, service}; !reflect.DeepEqual(data["serviceMap"], want) {
		t.Fatalf("serviceMap = %v\nwant %v", data["serviceMap"], want)
	}

	data = exec(t, s, `{ serviceMap(service: "frontend") {`+serviceMapFields+`} }`, nil)
	if want := []any{service}; !reflect.DeepEqual(data["serviceMap"], want) {
		t.Fatalf("serviceMap(service) = %v\nwant %v", data["serviceMap"], want)
	}

	data = exec(t, s, `{ serviceMap(from: "2000-01-01T00:00:00Z", to: "2000-01-02T00:00:00Z") { source } }`, nil)
	if want := []any{}; !reflect.DeepEqual(data["serviceMap"], want) {
		t.Fatalf("serviceMap outside the window = %v, want none", data["serviceMap"])
	}

	data = exec(t, s, `query($id: ID!) { trace(traceId: $id) { serviceMap {`+serviceMapFields+`} } }`,
		map[string]any{"id": pcommon.TraceID([16]byte{7}).String()})
	if want := []any{database, service}; !reflect.DeepEqual(data["trace"].(map[string]any)["serviceMap"], want) {
		t.Fatalf("trace.serviceMap = %v\nwant %v", data["trace"], want)
	}
}

// traceSearch must be accepted by traces(search:) and find the calls' trace,
// including names that need escaping.
func TestServiceMapTraceSearchSelectsTheCalls(t *testing.T) {
	s := seedServiceMap(t)
	data := exec(t, s, `{ serviceMap { operations(first: 100) { name traceSearch } } }`, nil)
	for _, edge := range data["serviceMap"].([]any) {
		for _, operation := range edge.(map[string]any)["operations"].([]any) {
			search := operation.(map[string]any)["traceSearch"]
			found := exec(t, s, `query($search: String) { traces(search: $search) { items { traceId } } }`, map[string]any{"search": search})
			if items := found["traces"].(map[string]any)["items"].([]any); len(items) != 1 {
				t.Errorf("traces(search: %q) = %v, want the seeded trace", search, items)
			}
		}
	}
}

func TestServiceMapOperationsRejectsOutOfRangeFirst(t *testing.T) {
	schema := otelopgraphql.MustNewSchema(seedServiceMap(t), testRuntime())
	resp := schema.Exec(context.Background(), `{ serviceMap { operations(first: 101) { name } } }`, "", nil)
	if len(resp.Errors) == 0 {
		t.Fatal("operations(first: 101) succeeded, want an error")
	}
}

func TestStatusQuery_StartedAtIsUTC(t *testing.T) {
	runtime := testRuntime()
	runtime.StartedAt = time.Date(2026, 8, 2, 15, 7, 0, 0, time.FixedZone("JST", 9*60*60))

	schema := otelopgraphql.MustNewSchema(seedStorage(t), runtime)
	resp := schema.Exec(context.Background(), `{ status { startedAt } }`, "", nil)
	if len(resp.Errors) > 0 {
		t.Fatalf("graphql errors: %+v", resp.Errors)
	}
	if got, want := string(resp.Data), `{"status":{"startedAt":"2026-08-02T06:07:00Z"}}`; got != want {
		t.Errorf("data = %s, want %s", got, want)
	}
}
