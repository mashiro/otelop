package storage

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

func TestStorage_DropsAndTombstonesOversizedTrace(t *testing.T) {
	var logs bytes.Buffer
	originalLogger := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(originalLogger) })

	s := openTestStorage(t, Options{})
	ctx := context.Background()
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	const oversizedTraceID = "11111111111111111111111111111111"
	const normalTraceID = "22222222222222222222222222222222"

	spans := make([]SpanRow, maxSpansPerTrace)
	for i := range spans {
		spans[i] = SpanRow{
			TraceID: oversizedTraceID, SpanID: fmt.Sprintf("%016x", i),
			ParentSpanID: "missing-parent", Name: "background",
			StartTS: base, EndTS: base.Add(time.Millisecond), ResourceHash: 1,
		}
	}
	resource := ResourceRow{ResourceHash: 1, ServiceName: "svc", Attributes: map[string]any{"service.name": "svc"}}
	s.writeTraces(ctx, TraceBatch{Resources: []ResourceRow{resource}, Spans: spans})

	s.writeTraces(ctx, TraceBatch{Resources: []ResourceRow{resource}, Spans: []SpanRow{
		{TraceID: oversizedTraceID, SpanID: "ffffffffffffffff", ParentSpanID: "missing-parent", Name: "overflow", StartTS: base, EndTS: base.Add(time.Millisecond), ResourceHash: 1},
		{TraceID: normalTraceID, SpanID: "0000000000000001", Name: "normal", StartTS: base, EndTS: base.Add(time.Millisecond), ResourceHash: 1},
	}})

	var oversizedCount, normalCount, tombstones, oversizedSummaries, normalSummaries int
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM spans WHERE trace_id = ?`, oversizedTraceID).Scan(&oversizedCount); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM spans WHERE trace_id = ?`, normalTraceID).Scan(&normalCount); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM dropped_traces WHERE trace_id = ?`, oversizedTraceID).Scan(&tombstones); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM trace_summaries WHERE trace_id = ?`, oversizedTraceID).Scan(&oversizedSummaries); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM trace_summaries WHERE trace_id = ?`, normalTraceID).Scan(&normalSummaries); err != nil {
		t.Fatal(err)
	}
	if oversizedCount != 0 || normalCount != 1 || tombstones != 1 || oversizedSummaries != 0 || normalSummaries != 1 {
		t.Fatalf("counts after overflow = spans oversized:%d normal:%d summaries oversized:%d normal:%d tombstones:%d",
			oversizedCount, normalCount, oversizedSummaries, normalSummaries, tombstones)
	}
	for _, want := range []string{
		"trace_id=" + oversizedTraceID,
		"span_count=10001",
		"limit=10000",
		"trace_service_name=svc",
		"trace_start_time=2026-01-01T00:00:00Z",
		"trace_end_time=2026-01-01T00:00:00.001Z",
		"trace_duration_ms=1",
		"trace_has_root=false",
	} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("oversized trace warning missing %q: %s", want, logs.String())
		}
	}
	if strings.Contains(logs.String(), "trace_root_span_name") {
		t.Errorf("rootless oversized trace warning unexpectedly includes a root span: %s", logs.String())
	}

	// Later fragments with the same trace ID must not recreate the trace.
	s.writeTraces(ctx, TraceBatch{Resources: []ResourceRow{resource}, Spans: []SpanRow{{
		TraceID: oversizedTraceID, SpanID: "eeeeeeeeeeeeeeee", Name: "late", StartTS: base, EndTS: base.Add(time.Millisecond), ResourceHash: 1,
	}}})
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM spans WHERE trace_id = ?`, oversizedTraceID).Scan(&oversizedCount); err != nil {
		t.Fatal(err)
	}
	if oversizedCount != 0 {
		t.Fatalf("oversized trace recreated with %d spans", oversizedCount)
	}
}

func openTestStorage(t *testing.T, opts Options) *Storage {
	t.Helper()
	s, err := Open(context.Background(), opts)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Errorf("Close: %v", err)
		}
	})
	return s
}

func buildTraces(traceID, spanID [16]byte, spanID8 [8]byte, name string, start time.Time) ptrace.Traces {
	td := ptrace.NewTraces()
	rs := td.ResourceSpans().AppendEmpty()
	rs.Resource().Attributes().PutStr("service.name", "svc")
	ss := rs.ScopeSpans().AppendEmpty()
	span := ss.Spans().AppendEmpty()
	span.SetTraceID(pcommon.TraceID(traceID))
	span.SetSpanID(pcommon.SpanID(spanID8))
	span.SetName(name)
	span.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
	span.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(10 * time.Millisecond)))
	return td
}

func TestStorage_AddTraces_IngestIsQueryable(t *testing.T) {
	s := openTestStorage(t, Options{})
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	td := buildTraces([16]byte{1}, [16]byte{}, [8]byte{1}, "op-a", start)

	s.AddTraces(context.Background(), td)
	s.Sync()

	var name, traceID string
	err := s.DB().QueryRowContext(context.Background(),
		`SELECT trace_id, name FROM spans WHERE span_id = ?`, "0100000000000000").
		Scan(&traceID, &name)
	if err != nil {
		t.Fatalf("query span: %v", err)
	}
	if name != "op-a" {
		t.Errorf("name = %q, want op-a", name)
	}

	var resourceCount int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM resources`).Scan(&resourceCount); err != nil {
		t.Fatalf("count resources: %v", err)
	}
	if resourceCount != 1 {
		t.Errorf("resources count = %d, want 1", resourceCount)
	}
}

func TestStorage_AddTraces_DuplicateSpanIsDeduped(t *testing.T) {
	s := openTestStorage(t, Options{})
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	td := buildTraces([16]byte{2}, [16]byte{}, [8]byte{2}, "op-b", start)

	// Simulate an OTLP re-send: the exact same span arrives twice.
	s.AddTraces(context.Background(), td)
	s.AddTraces(context.Background(), td)
	s.Sync()

	var count int
	err := s.DB().QueryRowContext(context.Background(),
		`SELECT count(*) FROM spans WHERE span_id = ?`, "0200000000000000").Scan(&count)
	if err != nil {
		t.Fatalf("count spans: %v", err)
	}
	if count != 1 {
		t.Errorf("span count = %d, want 1 (duplicate should be deduped)", count)
	}
}

func TestStorage_AddMetrics_IngestIsQueryable(t *testing.T) {
	s := openTestStorage(t, Options{})
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	sm := rm.ScopeMetrics().AppendEmpty()
	sm.SetSchemaUrl("https://opentelemetry.io/schemas/1.30.0")
	sm.Scope().SetName("example.metrics")
	sm.Scope().SetVersion("1.2.3")
	sm.Scope().Attributes().PutStr("library.language", "go")
	m := sm.Metrics().AppendEmpty()
	m.SetName("cpu.usage")
	dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
	dp.SetDoubleValue(0.75)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))

	s.AddMetrics(context.Background(), md)
	s.Sync()

	var value float64
	err := s.DB().QueryRowContext(context.Background(), `
		SELECT coalesce(p.value_double, cast(p.value_int AS DOUBLE)) FROM metric_points p
		JOIN metric_series s ON s.series_key = p.series_key
		WHERE s.metric_name = ?
	`, "cpu.usage").Scan(&value)
	if err != nil {
		t.Fatalf("query metric point: %v", err)
	}
	if value != 0.75 {
		t.Errorf("value = %v, want 0.75", value)
	}

	var scopeName, scopeVersion, scopeSchemaURL, scopeLanguage string
	err = s.DB().QueryRowContext(context.Background(), `
		SELECT scope_name, scope_version, scope_schema_url,
		       scope_attributes->>'library.language'
		FROM metric_series WHERE metric_name = ?
	`, "cpu.usage").Scan(&scopeName, &scopeVersion, &scopeSchemaURL, &scopeLanguage)
	if err != nil {
		t.Fatalf("query metric scope: %v", err)
	}
	if scopeName != "example.metrics" || scopeVersion != "1.2.3" ||
		scopeSchemaURL != "https://opentelemetry.io/schemas/1.30.0" || scopeLanguage != "go" {
		t.Errorf("scope = %q/%q/%q/%q", scopeName, scopeVersion, scopeSchemaURL, scopeLanguage)
	}
}

func TestStorage_AddMetrics_PreservesRawOTLPFields(t *testing.T) {
	s := openTestStorage(t, Options{})
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.SetSchemaUrl("https://opentelemetry.io/schemas/1.40.0")
	rm.Resource().Attributes().PutStr("service.name", "raw-svc")
	rm.Resource().SetDroppedAttributesCount(3)
	sm := rm.ScopeMetrics().AppendEmpty()
	sm.Scope().SetDroppedAttributesCount(2)
	now := time.Now()

	gauge := sm.Metrics().AppendEmpty()
	gauge.SetName("exact.int")
	gaugePoint := gauge.SetEmptyGauge().DataPoints().AppendEmpty()
	gaugePoint.SetIntValue(9_007_199_254_740_993)
	gaugePoint.SetFlags(pmetric.DefaultDataPointFlags.WithNoRecordedValue(true))
	gaugePoint.SetTimestamp(pcommon.NewTimestampFromTime(now))
	gaugePoint.Attributes().PutInt("exact.attribute", 9_007_199_254_740_993)
	exemplar := gaugePoint.Exemplars().AppendEmpty()
	exemplar.SetIntValue(9_007_199_254_740_995)
	exemplar.SetTimestamp(pcommon.NewTimestampFromTime(now))
	exemplar.FilteredAttributes().PutStr("reason", "sampled")

	histogram := sm.Metrics().AppendEmpty()
	histogram.SetName("exact.count")
	histogramData := histogram.SetEmptyHistogram()
	histogramData.SetAggregationTemporality(pmetric.AggregationTemporalityDelta)
	histogramPoint := histogramData.DataPoints().AppendEmpty()
	histogramPoint.SetCount(9_007_199_254_740_993)
	histogramPoint.SetTimestamp(pcommon.NewTimestampFromTime(now))
	histogramPoint.ExplicitBounds().FromRaw([]float64{1})
	histogramPoint.BucketCounts().FromRaw([]uint64{9_007_199_254_740_993, 0})

	summary := sm.Metrics().AppendEmpty()
	summary.SetName("raw.summary")
	summaryPoint := summary.SetEmptySummary().DataPoints().AppendEmpty()
	summaryPoint.SetCount(2)
	summaryPoint.SetSum(3)
	summaryPoint.SetTimestamp(pcommon.NewTimestampFromTime(now))
	quantile := summaryPoint.QuantileValues().AppendEmpty()
	quantile.SetQuantile(0.99)
	quantile.SetValue(2.5)

	s.AddMetrics(context.Background(), md)
	s.Sync()

	var value int64
	var flags uint32
	var numberKind string
	var seriesAttrsRaw []byte
	var ingestedAt time.Time
	err := s.DB().QueryRowContext(context.Background(), `
		SELECT p.value_int, p.flags, s.number_kind, p.ingested_at, s.attributes_raw
		FROM metric_points p JOIN metric_series s USING (series_key)
		WHERE s.metric_name = 'exact.int'
	`).Scan(&value, &flags, &numberKind, &ingestedAt, &seriesAttrsRaw)
	if err != nil {
		t.Fatal(err)
	}
	if value != 9_007_199_254_740_993 || flags != 1 || numberKind != "int" {
		t.Fatalf("raw scalar = %d flags=%d kind=%q", value, flags, numberKind)
	}
	if ingestedAt.IsZero() {
		t.Fatal("point ingestion timestamp was not retained")
	}
	if !bytes.HasPrefix(seriesAttrsRaw, otlpAttributesEncodingPrefix) {
		t.Fatalf("series attributes raw = %x", seriesAttrsRaw)
	}

	var count uint64
	if err := s.DB().QueryRowContext(context.Background(), `
		SELECT p.count FROM metric_points p JOIN metric_series s USING (series_key)
		WHERE s.metric_name = 'exact.count'
	`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 9_007_199_254_740_993 {
		t.Fatalf("raw count = %d", count)
	}

	var q, qv float64
	if err := s.DB().QueryRowContext(context.Background(), `
		SELECT p.summary_quantiles[1], p.summary_quantile_values[1]
		FROM metric_points p JOIN metric_series s USING (series_key)
		WHERE s.metric_name = 'raw.summary'
	`).Scan(&q, &qv); err != nil {
		t.Fatal(err)
	}
	if q != 0.99 || qv != 2.5 {
		t.Fatalf("summary quantile = %v/%v", q, qv)
	}

	var exemplarValue int64
	var reason string
	var exemplarAttrsRaw []byte
	if err := s.DB().QueryRowContext(context.Background(), `
		SELECT value_int, filtered_attributes->>'reason', filtered_attributes_raw FROM metric_exemplars
	`).Scan(&exemplarValue, &reason, &exemplarAttrsRaw); err != nil {
		t.Fatal(err)
	}
	if exemplarValue != 9_007_199_254_740_995 || reason != "sampled" {
		t.Fatalf("exemplar = %d/%q", exemplarValue, reason)
	}
	if !bytes.HasPrefix(exemplarAttrsRaw, otlpAttributesEncodingPrefix) {
		t.Fatalf("exemplar attributes raw = %x", exemplarAttrsRaw)
	}

	var resourceSchemaURL string
	var resourceDropped, scopeDropped uint32
	if err := s.DB().QueryRowContext(context.Background(), `SELECT schema_url, dropped_attributes_count FROM resources`).Scan(&resourceSchemaURL, &resourceDropped); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(context.Background(), `SELECT max(scope_dropped_attributes_count) FROM metric_series`).Scan(&scopeDropped); err != nil {
		t.Fatal(err)
	}
	if resourceSchemaURL != "https://opentelemetry.io/schemas/1.40.0" || resourceDropped != 3 || scopeDropped != 2 {
		t.Fatalf("resource/scope metadata = %q/%d/%d", resourceSchemaURL, resourceDropped, scopeDropped)
	}
}

func TestStorage_AddMetrics_SeriesMetadataRefreshesLastSeen(t *testing.T) {
	s := openTestStorage(t, Options{})
	newMetric := func(v float64, ts time.Time) pmetric.Metrics {
		md := pmetric.NewMetrics()
		rm := md.ResourceMetrics().AppendEmpty()
		sm := rm.ScopeMetrics().AppendEmpty()
		m := sm.Metrics().AppendEmpty()
		m.SetName("requests")
		dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
		dp.SetDoubleValue(v)
		dp.SetTimestamp(pcommon.NewTimestampFromTime(ts))
		return md
	}

	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s.AddMetrics(context.Background(), newMetric(1, t0))
	s.Sync()

	var firstSeen1, lastSeen1 time.Time
	err := s.DB().QueryRowContext(context.Background(),
		`SELECT first_seen, last_seen FROM metric_series WHERE metric_name = 'requests'`).
		Scan(&firstSeen1, &lastSeen1)
	if err != nil {
		t.Fatalf("query series (1st): %v", err)
	}

	t1 := t0.Add(time.Second)
	s.AddMetrics(context.Background(), newMetric(2, t1))
	s.Sync()

	var firstSeen2, lastSeen2 time.Time
	var seriesCount int
	err = s.DB().QueryRowContext(context.Background(),
		`SELECT first_seen, last_seen FROM metric_series WHERE metric_name = 'requests'`).
		Scan(&firstSeen2, &lastSeen2)
	if err != nil {
		t.Fatalf("query series (2nd): %v", err)
	}
	if err := s.DB().QueryRowContext(context.Background(),
		`SELECT count(*) FROM metric_series WHERE metric_name = 'requests'`).Scan(&seriesCount); err != nil {
		t.Fatalf("count series: %v", err)
	}

	if seriesCount != 1 {
		t.Fatalf("expected exactly 1 metric_series row across two batches, got %d", seriesCount)
	}
	if !firstSeen1.Equal(firstSeen2) {
		t.Errorf("first_seen changed across batches: %v -> %v", firstSeen1, firstSeen2)
	}
	if !lastSeen2.After(lastSeen1) {
		t.Errorf("last_seen did not advance: %v -> %v", lastSeen1, lastSeen2)
	}
}

func TestStorage_AddLogs_IngestIsQueryable(t *testing.T) {
	s := openTestStorage(t, Options{})
	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	rl.Resource().Attributes().PutStr("service.name", "svc")
	sl := rl.ScopeLogs().AppendEmpty()
	lr := sl.LogRecords().AppendEmpty()
	lr.SetTimestamp(pcommon.NewTimestampFromTime(time.Now()))
	lr.Body().SetStr("hello")
	lr.SetTraceID(pcommon.TraceID([16]byte{9}))

	s.AddLogs(context.Background(), ld)
	s.Sync()

	var body string
	err := s.DB().QueryRowContext(context.Background(), `SELECT body FROM logs WHERE trace_id = ?`,
		pcommon.TraceID([16]byte{9}).String()).Scan(&body)
	if err != nil {
		t.Fatalf("query log: %v", err)
	}
	if body != "hello" {
		t.Errorf("body = %q, want hello", body)
	}
}

// TestStorage_TimestampNanosecondFidelity is the fidelity check the task
// requires: a timestamp with non-zero sub-microsecond nanoseconds must
// round-trip exactly through the Appender (spans.start_ts) and back out
// through a normal query.
func TestStorage_TimestampNanosecondFidelity(t *testing.T) {
	s := openTestStorage(t, Options{})
	start := time.Date(2026, 7, 11, 12, 0, 0, 123456789, time.UTC)
	td := buildTraces([16]byte{3}, [16]byte{}, [8]byte{3}, "ns-span", start)

	s.AddTraces(context.Background(), td)
	s.Sync()

	var got time.Time
	err := s.DB().QueryRowContext(context.Background(),
		`SELECT start_ts FROM spans WHERE span_id = ?`, "0300000000000000").Scan(&got)
	if err != nil {
		t.Fatalf("query start_ts: %v", err)
	}
	if got.Nanosecond() != 123456789 {
		t.Errorf("start_ts nanosecond = %d, want 123456789 (TIMESTAMP_NS should preserve full precision)", got.Nanosecond())
	}
	if !got.Equal(start) {
		t.Errorf("start_ts = %v, want %v", got, start)
	}
}

func TestStorage_Sync_WaitsForEnqueuedWork(t *testing.T) {
	s := openTestStorage(t, Options{})
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 20; i++ {
		td := buildTraces([16]byte{4}, [16]byte{}, [8]byte{byte(i)}, "op", start)
		s.AddTraces(context.Background(), td)
	}
	s.Sync()

	var count int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM spans`).Scan(&count); err != nil {
		t.Fatalf("count spans: %v", err)
	}
	if count != 20 {
		t.Errorf("spans count = %d, want 20 (Sync should block until all enqueued batches are written)", count)
	}
}

func TestStorage_Close_DrainsPendingWrites(t *testing.T) {
	// File-backed: Close tears down every connection (including the general
	// pool DB() returns), so verifying "the write actually landed" requires
	// reopening the database file afterwards rather than reusing a handle
	// into a database that no longer exists (as an in-memory one would).
	dir := t.TempDir()
	path := filepath.Join(dir, "otelop.duckdb")

	s, err := Open(context.Background(), Options{Path: path})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		td := buildTraces([16]byte{5}, [16]byte{}, [8]byte{byte(i)}, "op", start)
		s.AddTraces(context.Background(), td)
	}

	// No Sync before Close: Close itself must drain whatever was already
	// enqueued rather than discarding it.
	if err := s.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	// A second Close must be a safe no-op.
	if err := s.Close(); err != nil {
		t.Errorf("second Close returned an error: %v", err)
	}

	// AddTraces after Close must not panic (send on closed channel) and
	// must not write anything.
	s.AddTraces(context.Background(), buildTraces([16]byte{6}, [16]byte{}, [8]byte{9}, "op", start))

	reopened := openTestStorage(t, Options{Path: path})
	var count int
	if err := reopened.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM spans`).Scan(&count); err != nil {
		t.Fatalf("count spans after close: %v", err)
	}
	if count != 5 {
		t.Errorf("spans count after Close = %d, want 5 (Close must drain pending writes)", count)
	}
}

func TestStorage_Sweep_DeletesExpiredFactsKeepsRecent(t *testing.T) {
	s := openTestStorage(t, Options{Retention: time.Hour})
	now := time.Now()

	old := buildTraces([16]byte{7}, [16]byte{}, [8]byte{1}, "old-span", now.Add(-2*time.Hour))
	recent := buildTraces([16]byte{7}, [16]byte{}, [8]byte{2}, "recent-span", now)
	s.AddTraces(context.Background(), old)
	s.AddTraces(context.Background(), recent)
	s.Sync()

	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep: %v", err)
	}

	var names []string
	rows, err := s.DB().QueryContext(context.Background(), `SELECT name FROM spans ORDER BY name`)
	if err != nil {
		t.Fatalf("query spans: %v", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names = append(names, name)
	}

	if len(names) != 1 || names[0] != "recent-span" {
		t.Errorf("spans after sweep = %v, want only [recent-span]", names)
	}
}

func TestStorage_Sweep_DeletesExemplarsWithExpiredMetricPoint(t *testing.T) {
	s := openTestStorage(t, Options{Retention: time.Hour})
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	sm := rm.ScopeMetrics().AppendEmpty()
	m := sm.Metrics().AppendEmpty()
	m.SetName("old.metric")
	dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
	dp.SetDoubleValue(1)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(time.Now().Add(-2 * time.Hour)))
	exemplar := dp.Exemplars().AppendEmpty()
	exemplar.SetDoubleValue(1)
	exemplar.SetTimestamp(dp.Timestamp())
	s.AddMetrics(context.Background(), md)
	s.Sync()

	if err := s.Sweep(context.Background()); err != nil {
		t.Fatal(err)
	}
	var pointCount, exemplarCount int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM metric_points`).Scan(&pointCount); err != nil {
		t.Fatal(err)
	}
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM metric_exemplars`).Scan(&exemplarCount); err != nil {
		t.Fatal(err)
	}
	if pointCount != 0 || exemplarCount != 0 {
		t.Fatalf("retained point/exemplar = %d/%d", pointCount, exemplarCount)
	}
}

func TestStorage_Sweep_PrunesOrphanedDimensionRows(t *testing.T) {
	s := openTestStorage(t, Options{Retention: time.Hour})
	now := time.Now()

	// Resource A only ever appears on an old span; resource B appears on a
	// recent one. After sweep, only resource B's dimension row should
	// remain.
	tdOld := ptrace.NewTraces()
	rsOld := tdOld.ResourceSpans().AppendEmpty()
	rsOld.Resource().Attributes().PutStr("service.name", "svc-old-only")
	spanOld := rsOld.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	spanOld.SetTraceID(pcommon.TraceID([16]byte{8}))
	spanOld.SetSpanID(pcommon.SpanID([8]byte{1}))
	spanOld.SetStartTimestamp(pcommon.NewTimestampFromTime(now.Add(-2 * time.Hour)))
	spanOld.SetEndTimestamp(pcommon.NewTimestampFromTime(now.Add(-2 * time.Hour)))

	tdRecent := ptrace.NewTraces()
	rsRecent := tdRecent.ResourceSpans().AppendEmpty()
	rsRecent.Resource().Attributes().PutStr("service.name", "svc-recent")
	spanRecent := rsRecent.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	spanRecent.SetTraceID(pcommon.TraceID([16]byte{8}))
	spanRecent.SetSpanID(pcommon.SpanID([8]byte{2}))
	spanRecent.SetStartTimestamp(pcommon.NewTimestampFromTime(now))
	spanRecent.SetEndTimestamp(pcommon.NewTimestampFromTime(now))

	s.AddTraces(context.Background(), tdOld)
	s.AddTraces(context.Background(), tdRecent)
	s.Sync()

	var beforeCount int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM resources`).Scan(&beforeCount); err != nil {
		t.Fatalf("count resources before sweep: %v", err)
	}
	if beforeCount != 2 {
		t.Fatalf("expected 2 resource rows before sweep, got %d", beforeCount)
	}

	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep: %v", err)
	}

	var names []string
	rows, err := s.DB().QueryContext(context.Background(), `SELECT service_name FROM resources ORDER BY service_name`)
	if err != nil {
		t.Fatalf("query resources: %v", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names = append(names, name)
	}
	if len(names) != 1 || names[0] != "svc-recent" {
		t.Errorf("resources after sweep = %v, want only [svc-recent]", names)
	}
}

// TestStorage_Sweep_KeepsResourcesReferencedOnlyByMetricSeries is the
// regression test for the metric_series resource_hash addition: the
// resources prune must count metric_series references as live, otherwise a
// sweep deletes resource rows that current metric series still point at,
// dangling every metric's resource join.
func TestStorage_Sweep_KeepsResourcesReferencedOnlyByMetricSeries(t *testing.T) {
	s := openTestStorage(t, Options{Retention: time.Hour})
	now := time.Now()

	// Resource "svc-metric-only" is referenced solely by a (recent) metric
	// series — no span or log ever carries it.
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc-metric-only")
	m := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	m.SetName("cpu")
	dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
	dp.SetDoubleValue(1)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(now))
	s.AddMetrics(context.Background(), md)

	// Resource "svc-span-only" is referenced solely by an expired span, so
	// the sweep must prune it — proving the prune still fires while the
	// metric-only resource survives.
	tdOld := ptrace.NewTraces()
	rsOld := tdOld.ResourceSpans().AppendEmpty()
	rsOld.Resource().Attributes().PutStr("service.name", "svc-span-only")
	spanOld := rsOld.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	spanOld.SetTraceID(pcommon.TraceID([16]byte{40}))
	spanOld.SetSpanID(pcommon.SpanID([8]byte{40}))
	spanOld.SetStartTimestamp(pcommon.NewTimestampFromTime(now.Add(-2 * time.Hour)))
	spanOld.SetEndTimestamp(pcommon.NewTimestampFromTime(now.Add(-2 * time.Hour)))
	s.AddTraces(context.Background(), tdOld)
	s.Sync()

	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep: %v", err)
	}

	var names []string
	rows, err := s.DB().QueryContext(context.Background(), `SELECT service_name FROM resources ORDER BY service_name`)
	if err != nil {
		t.Fatalf("query resources: %v", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan: %v", err)
		}
		names = append(names, name)
	}
	if len(names) != 1 || names[0] != "svc-metric-only" {
		t.Errorf("resources after sweep = %v, want only [svc-metric-only]", names)
	}
}

// TestStorage_Sweep_MaxSizeTrimsOldestDaysUntilUnderCeiling drives
// enforceMaxSize's "delete the oldest day repeatedly until under MaxSize"
// loop with a fake sizeFn so a few rows can stand in for gigabytes. The fake
// shrinks by a fixed amount per deleted day, which is enough to test the
// loop's control flow (deletes oldest-first, stops once under the ceiling)
// while the actual row deletion still runs for real against the database.
func TestStorage_Sweep_MaxSizeTrimsOldestDaysUntilUnderCeiling(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "otelop.duckdb")
	s := openTestStorage(t, Options{Path: path, Retention: 365 * 24 * time.Hour})

	now := time.Now()
	const days = 5
	for day := 0; day < days; day++ {
		ts := now.Add(-time.Duration(days-1-day) * 24 * time.Hour)
		td := buildTraces([16]byte{10}, [16]byte{}, [8]byte{byte(day)}, "day-span", ts)
		s.AddTraces(context.Background(), td)
	}
	s.Sync()

	const perDayBytes = int64(100)
	calls := 0
	s.sizeFn = func(context.Context) (int64, error) {
		size := int64(days)*perDayBytes - int64(calls)*perDayBytes
		calls++
		return size, nil
	}
	// Sized to converge after exactly 3 deletions (500 -> 400 -> 300 -> 200 <= 200).
	s.opts.MaxSize = 2 * perDayBytes

	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep: %v", err)
	}

	var remaining int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM spans`).Scan(&remaining); err != nil {
		t.Fatalf("count spans: %v", err)
	}
	if remaining != 2 {
		t.Fatalf("spans remaining = %d, want 2 (the fake sizeFn should force exactly 3 of 5 days to be deleted)", remaining)
	}

	// The two most recent days (day3, day4) must be the ones that survived.
	var oldestRemaining time.Time
	if err := s.DB().QueryRowContext(context.Background(), `SELECT min(start_ts) FROM spans`).Scan(&oldestRemaining); err != nil {
		t.Fatalf("min(start_ts): %v", err)
	}
	day3Ts := now.Add(-1 * 24 * time.Hour)
	if oldestRemaining.Before(day3Ts.Add(-time.Minute)) {
		t.Errorf("oldest remaining span start_ts = %v, want >= day3 (%v) — expected the 3 oldest days to be deleted first", oldestRemaining, day3Ts)
	}
}

func TestStorage_Sweep_SkipsMaxSizeForInMemoryDB(t *testing.T) {
	s := openTestStorage(t, Options{Path: "", MaxSize: 1}) // absurdly small ceiling
	td := buildTraces([16]byte{11}, [16]byte{}, [8]byte{1}, "op", time.Now())
	s.AddTraces(context.Background(), td)
	s.Sync()

	// Must not attempt os.Stat("") or otherwise fail for an in-memory DB.
	if err := s.Sweep(context.Background()); err != nil {
		t.Fatalf("Sweep on in-memory db with tiny MaxSize: %v", err)
	}

	var count int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM spans`).Scan(&count); err != nil {
		t.Fatalf("count spans: %v", err)
	}
	if count != 1 {
		t.Errorf("in-memory sweep should not have trimmed anything, spans = %d, want 1", count)
	}
}

func TestStorage_Open_DefaultsRetentionAndMaxSize(t *testing.T) {
	s, err := Open(context.Background(), Options{})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = s.Close() }()

	if s.opts.Retention != defaultRetention {
		t.Errorf("Retention = %v, want default %v", s.opts.Retention, defaultRetention)
	}
	if s.opts.MaxSize != defaultMaxSize {
		t.Errorf("MaxSize = %d, want default %d", s.opts.MaxSize, defaultMaxSize)
	}
	if s.opts.MemoryLimit != defaultMemoryLimit {
		t.Errorf("MemoryLimit = %d, want default %d", s.opts.MemoryLimit, defaultMemoryLimit)
	}
}

// TestStorage_Open_AppliesConfiguredMemoryLimit asserts the configured
// memory_limit actually reaches DuckDB, not just s.opts.MemoryLimit's
// bookkeeping copy.
func TestStorage_Open_AppliesConfiguredMemoryLimit(t *testing.T) {
	s := openTestStorage(t, Options{MemoryLimit: 256 << 20})

	var got string
	if err := s.DB().QueryRowContext(context.Background(), "SELECT current_setting('memory_limit')").Scan(&got); err != nil {
		t.Fatalf("query current_setting(memory_limit): %v", err)
	}
	if got != "256.0 MiB" {
		t.Errorf("current_setting(memory_limit) = %q, want %q", got, "256.0 MiB")
	}
	if s.MemoryLimit() != 256<<20 {
		t.Errorf("MemoryLimit() = %d, want %d", s.MemoryLimit(), 256<<20)
	}
}

// TestStorage_Open_DefaultMemoryLimitAppliesToDuckDB is the unset-option
// counterpart of TestStorage_Open_AppliesConfiguredMemoryLimit: the default
// substituted in Open must reach DuckDB the same way an explicit value does.
func TestStorage_Open_DefaultMemoryLimitAppliesToDuckDB(t *testing.T) {
	s := openTestStorage(t, Options{})

	var got string
	if err := s.DB().QueryRowContext(context.Background(), "SELECT current_setting('memory_limit')").Scan(&got); err != nil {
		t.Fatalf("query current_setting(memory_limit): %v", err)
	}
	if got != "512.0 MiB" {
		t.Errorf("current_setting(memory_limit) = %q, want %q", got, "512.0 MiB")
	}
}

// TestStorage_Open_MemoryLimitSurvivesURLSpecialPath covers a "#" in the
// storage path, which duckdb-go's DSN parsing reads as a URL fragment.
func TestStorage_Open_MemoryLimitSurvivesURLSpecialPath(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "otelop#data")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	s := openTestStorage(t, Options{Path: filepath.Join(dir, "otelop.duckdb"), MemoryLimit: 256 << 20})

	var got string
	if err := s.DB().QueryRowContext(context.Background(), "SELECT current_setting('memory_limit')").Scan(&got); err != nil {
		t.Fatalf("query current_setting(memory_limit): %v", err)
	}
	if got != "256.0 MiB" {
		t.Errorf("current_setting(memory_limit) = %q, want %q", got, "256.0 MiB")
	}
}

func TestStorage_Open_FileBacked(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "otelop.duckdb")
	s := openTestStorage(t, Options{Path: path})

	td := buildTraces([16]byte{12}, [16]byte{}, [8]byte{1}, "op", time.Now())
	s.AddTraces(context.Background(), td)
	s.Sync()

	var count int
	if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM spans`).Scan(&count); err != nil {
		t.Fatalf("count spans: %v", err)
	}
	if count != 1 {
		t.Fatalf("spans count = %d, want 1", count)
	}
}

// TestStorage_OnCommit_FiresPerSignalAfterFlush verifies the OnCommit hook —
// the seam internal/broadcast attaches to — fires exactly once per AddX call
// (batching all rows written in that call), after the rows are already
// durably queryable, and never before.
func TestStorage_OnCommit_FiresPerSignalAfterFlush(t *testing.T) {
	var mu sync.Mutex
	var events []CommitEvent
	s, err := Open(context.Background(), Options{OnCommit: func(_ context.Context, ev CommitEvent) {
		mu.Lock()
		defer mu.Unlock()
		events = append(events, ev)
	}})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	td := buildTraces([16]byte{20}, [16]byte{}, [8]byte{20}, "op-commit", start)
	s.AddTraces(context.Background(), td)
	s.Sync()

	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	rl.Resource().Attributes().PutStr("service.name", "svc")
	sl := rl.ScopeLogs().AppendEmpty()
	lr := sl.LogRecords().AppendEmpty()
	lr.SetTimestamp(pcommon.NewTimestampFromTime(start))
	lr.Body().SetStr("committed")
	s.AddLogs(context.Background(), ld)
	s.Sync()

	mu.Lock()
	defer mu.Unlock()
	if len(events) != 2 {
		t.Fatalf("events = %d, want 2 (one per AddX call)", len(events))
	}
	if events[0].Kind != KindTraces {
		t.Errorf("events[0].Kind = %v, want KindTraces", events[0].Kind)
	}
	if len(events[0].Traces.Spans) != 1 || events[0].Traces.Spans[0].Name != "op-commit" {
		t.Errorf("events[0].Traces.Spans = %+v, want 1 span named op-commit", events[0].Traces.Spans)
	}
	if len(events[0].Traces.Summaries) != 1 || events[0].Traces.Summaries[0].SpanCount != 1 {
		t.Errorf("events[0].Traces.Summaries = %+v, want committed one-span summary", events[0].Traces.Summaries)
	}
	if events[1].Kind != KindLogs {
		t.Errorf("events[1].Kind = %v, want KindLogs", events[1].Kind)
	}
	if len(events[1].Logs.Logs) != 1 || events[1].Logs.Logs[0].Body != "committed" {
		t.Errorf("events[1].Logs.Logs = %+v, want 1 log with body 'committed'", events[1].Logs.Logs)
	}
}

// TestStorage_OnCommit_DeliversInCommitOrder verifies that moving OnCommit
// delivery off the writer goroutine (a dedicated goroutine reached through a
// bounded channel, see Options.OnCommit) doesn't reorder events: several
// batches enqueued back-to-back without an intervening Sync must still be
// delivered in the exact order they were committed.
func TestStorage_OnCommit_DeliversInCommitOrder(t *testing.T) {
	var mu sync.Mutex
	var names []string
	s, err := Open(context.Background(), Options{OnCommit: func(_ context.Context, ev CommitEvent) {
		mu.Lock()
		defer mu.Unlock()
		for _, sp := range ev.Traces.Spans {
			names = append(names, sp.Name)
		}
	}})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	want := []string{"first", "second", "third"}
	for i, name := range want {
		td := buildTraces([16]byte{41}, [16]byte{}, [8]byte{byte(i)}, name, start)
		s.AddTraces(context.Background(), td)
	}
	s.Sync()

	mu.Lock()
	defer mu.Unlock()
	if !slices.Equal(names, want) {
		t.Errorf("commit events delivered as %v, want %v (in commit order)", names, want)
	}
}

func TestStorage_OnCommitBatch_CoalescesAdjacentMetricsInOrder(t *testing.T) {
	var mu sync.Mutex
	var batchSizes []int
	var values []int64
	firstDelivery := make(chan struct{})
	releaseFirst := make(chan struct{})
	var first sync.Once
	s, err := Open(context.Background(), Options{OnCommitBatch: func(deliveries []CommitDelivery) {
		blocked := false
		first.Do(func() {
			blocked = true
			close(firstDelivery)
		})
		if blocked {
			<-releaseFirst
		}
		mu.Lock()
		defer mu.Unlock()
		batchSizes = append(batchSizes, len(deliveries))
		for _, delivery := range deliveries {
			values = append(values, *delivery.Event.Metrics.Points[0].ValueInt)
		}
	}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	for i := 0; i < 20; i++ {
		md := pmetric.NewMetrics()
		metric := md.ResourceMetrics().AppendEmpty().ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
		metric.SetName("batch.gauge")
		point := metric.SetEmptyGauge().DataPoints().AppendEmpty()
		point.SetIntValue(int64(i))
		point.SetTimestamp(pcommon.NewTimestampFromTime(time.Unix(int64(i+1), 0)))
		s.AddMetrics(context.Background(), md)
	}
	<-firstDelivery
	deadline := time.Now().Add(5 * time.Second)
	for {
		var count int
		if err := s.DB().QueryRowContext(context.Background(), `SELECT count(*) FROM metric_points`).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count == 20 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("writer persisted %d/20 points before timeout", count)
		}
		time.Sleep(time.Millisecond)
	}
	close(releaseFirst)
	s.Sync()

	mu.Lock()
	defer mu.Unlock()
	if !slices.Equal(values, []int64{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19}) {
		t.Fatalf("delivery values = %v, want commit order", values)
	}
	coalesced := false
	for _, size := range batchSizes {
		if size > metricCommitBatchSize {
			t.Fatalf("delivery batch size = %d, max %d", size, metricCommitBatchSize)
		}
		if size > 1 {
			coalesced = true
		}
	}
	if !coalesced {
		t.Fatalf("metric commits were not coalesced: batch sizes %v", batchSizes)
	}
}

func TestStorage_OpenRejectsBothCommitCallbacks(t *testing.T) {
	_, err := Open(context.Background(), Options{
		OnCommit:      func(context.Context, CommitEvent) {},
		OnCommitBatch: func([]CommitDelivery) {},
	})
	if err == nil {
		t.Fatal("Open accepted both OnCommit and OnCommitBatch")
	}
}

// TestStorage_OnCommit_CloseWaitsForInFlightDelivery verifies Close's
// documented guarantee: a CommitEvent already dispatched to the delivery
// goroutine (see Options.OnCommit) fires before Close returns, even when the
// caller never called Sync first — Close itself must drain the pending
// write AND wait for the resulting delivery.
func TestStorage_OnCommit_CloseWaitsForInFlightDelivery(t *testing.T) {
	var mu sync.Mutex
	var delivered bool
	s, err := Open(context.Background(), Options{OnCommit: func(_ context.Context, _ CommitEvent) {
		mu.Lock()
		delivered = true
		mu.Unlock()
	}})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	td := buildTraces([16]byte{42}, [16]byte{}, [8]byte{42}, "op-close", start)
	s.AddTraces(context.Background(), td)

	// Deliberately no Sync(): Close alone must drain the write queue and
	// wait for the commit event it produces to be delivered.
	if err := s.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if !delivered {
		t.Error("OnCommit event was not delivered before Close returned")
	}
}

func TestStorage_Clear_DeletesEveryTableAndResetsCaches(t *testing.T) {
	s := openTestStorage(t, Options{})
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	td := buildTraces([16]byte{30}, [16]byte{}, [8]byte{30}, "op-clear", start)
	s.AddTraces(context.Background(), td)

	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	rm.Resource().Attributes().PutStr("service.name", "svc")
	sm := rm.ScopeMetrics().AppendEmpty()
	m := sm.Metrics().AppendEmpty()
	m.SetName("cpu")
	g := m.SetEmptyGauge()
	dp := g.DataPoints().AppendEmpty()
	dp.SetDoubleValue(1)
	dp.SetTimestamp(pcommon.NewTimestampFromTime(start))
	s.AddMetrics(context.Background(), md)

	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	rl.Resource().Attributes().PutStr("service.name", "svc")
	sl := rl.ScopeLogs().AppendEmpty()
	lr := sl.LogRecords().AppendEmpty()
	lr.SetTimestamp(pcommon.NewTimestampFromTime(start))
	lr.Body().SetStr("to-be-cleared")
	s.AddLogs(context.Background(), ld)
	s.Sync()

	if err := s.Clear(context.Background()); err != nil {
		t.Fatalf("Clear: %v", err)
	}

	stats, err := s.DBStats(context.Background())
	if err != nil {
		t.Fatalf("DBStats: %v", err)
	}
	if stats.Resources != 0 || stats.MetricSeries != 0 || stats.Spans != 0 || stats.MetricPoints != 0 || stats.Logs != 0 {
		t.Fatalf("DBStats after Clear = %+v, want all zero", stats)
	}

	// resourceCache must be reset too: re-adding the same resource after a
	// Clear must re-insert the dimension row rather than skip it as "known".
	s.AddTraces(context.Background(), td)
	s.Sync()
	stats, err = s.DBStats(context.Background())
	if err != nil {
		t.Fatalf("DBStats: %v", err)
	}
	if stats.Resources != 1 || stats.Spans != 1 {
		t.Fatalf("DBStats after re-add = %+v, want resources=1 spans=1", stats)
	}
}

// TestStorage_Sweep_MaxSizeIgnoresReusableFreeBlocks covers a file that stays
// large after retention frees most of its blocks: DuckDB only truncates
// trailing free blocks, so with live data after the freed ones the file keeps
// its size while the data actually stored is far below MaxSize. Trimming on
// file size there deleted live days for space DuckDB would have reused.
func TestStorage_Sweep_MaxSizeIgnoresReusableFreeBlocks(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "otelop.duckdb")
	s := openTestStorage(t, Options{Path: path, Retention: 7 * 24 * time.Hour})

	expired := time.Now().Add(-30 * 24 * time.Hour)
	if _, err := s.DB().ExecContext(ctx, `
		INSERT INTO metric_points (id, series_key, ts, ingested_at, flags, value_double)
		SELECT uuid(), n % 100, make_timestamp_ns(?::BIGINT + n), make_timestamp_ns(?::BIGINT + n), 0, random()
		FROM range(2000000) t(n)`, expired.UnixNano(), expired.UnixNano()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB().ExecContext(ctx, `CHECKPOINT`); err != nil {
		t.Fatal(err)
	}
	s.AddTraces(ctx, buildTraces([16]byte{12}, [16]byte{}, [8]byte{1}, "live", time.Now()))
	s.Sync()
	if _, err := s.DB().ExecContext(ctx, `CHECKPOINT`); err != nil {
		t.Fatal(err)
	}

	before, err := s.fileSize()
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MaxSize = before / 2

	if err := s.Sweep(ctx); err != nil {
		t.Fatalf("Sweep: %v", err)
	}
	after, err := s.fileSize()
	if err != nil {
		t.Fatal(err)
	}
	if after <= s.opts.MaxSize {
		t.Fatalf("file shrank to %d (MaxSize %d); the fixture must keep freed blocks inside the file", after, s.opts.MaxSize)
	}
	var live int
	if err := s.DB().QueryRowContext(ctx, `SELECT count(*) FROM spans`).Scan(&live); err != nil {
		t.Fatal(err)
	}
	result, _ := s.LastSweep()
	if live != 1 || result.MaxSizeIterations != 0 {
		t.Fatalf("live spans = %d, max_size iterations = %d; want the live span kept and no max_size trim", live, result.MaxSizeIterations)
	}
}

func TestStorage_Sweep_MaxSizeTrimsWhenStoredDataExceedsCeiling(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "otelop.duckdb")
	s := openTestStorage(t, Options{Path: path, Retention: 7 * 24 * time.Hour})

	now := time.Now()
	start := now.Add(-3 * 24 * time.Hour)
	const rows = 2000000
	step := int64(3*24*time.Hour) / rows
	if _, err := s.DB().ExecContext(ctx, `
		INSERT INTO metric_points (id, series_key, ts, ingested_at, flags, value_double)
		SELECT uuid(), n % 100, make_timestamp_ns(?::BIGINT + n * ?), make_timestamp_ns(?::BIGINT + n * ?), 0, random()
		FROM range(?) t(n)`, start.UnixNano(), step, start.UnixNano(), step, rows); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB().ExecContext(ctx, `CHECKPOINT`); err != nil {
		t.Fatal(err)
	}
	used, err := s.usedSize(ctx)
	if err != nil {
		t.Fatal(err)
	}
	s.opts.MaxSize = used / 2

	if err := s.Sweep(ctx); err != nil {
		t.Fatalf("Sweep: %v", err)
	}
	result, _ := s.LastSweep()
	after, err := s.usedSize(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var newest time.Time
	if err := s.DB().QueryRowContext(ctx, `SELECT max(ts) FROM metric_points`).Scan(&newest); err != nil {
		t.Fatal(err)
	}
	if result.MaxSizeIterations == 0 || after > s.opts.MaxSize || newest.Before(now.Add(-time.Hour)) {
		t.Fatalf("iterations = %d, used %d -> %d (MaxSize %d), newest %v; want oldest days trimmed under the ceiling and the newest data kept",
			result.MaxSizeIterations, used, after, s.opts.MaxSize, newest)
	}
}

func TestWriteMetricsRetryAndMixedSeries(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	now := time.Now()
	batch := ConvertMetrics(buildHistogram("duration", "svc", 1, 2, 2, 2, now))
	// Fail the point append after the dimension writes, then retry.
	if _, err := s.writer.ExecContext(ctx, "ALTER TABLE metric_points RENAME TO unavailable_points"); err != nil {
		t.Fatal(err)
	}
	s.writeMetrics(ctx, batch)
	if _, err := s.writer.ExecContext(ctx, "ALTER TABLE unavailable_points RENAME TO metric_points"); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := s.DB().QueryRowContext(ctx, "SELECT count(*) FROM metric_series").Scan(&count); err != nil || count != 0 {
		t.Fatalf("after rollback: series = %d, want 0, err = %v", count, err)
	}
	s.writeMetrics(ctx, batch)
	if err := s.DB().QueryRowContext(ctx, `
		SELECT count(*) FROM metric_points
		JOIN metric_series USING (series_key)
		JOIN histogram_layouts ON histogram_layout_hash = layout_hash
		JOIN resources USING (resource_hash)`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("after retry: joined points = %d, want 1, err = %v", count, err)
	}

	other := ConvertMetrics(buildHistogram("latency", "svc", 2, 4, 2, 2, now))
	batch.Series[0].Description = "updated"
	batch.Series = append(batch.Series, other.Series...)
	batch.Points = append(batch.Points, other.Points...)
	s.writeMetrics(ctx, batch)
	if err := s.DB().QueryRowContext(ctx, `
		SELECT count(*) FROM metric_points JOIN metric_series USING (series_key)
		WHERE metric_name = 'latency' OR (metric_name = 'duration' AND description = 'updated')`).Scan(&count); err != nil || count != 3 {
		t.Fatalf("mixed batch: joined points = %d, want 3, err = %v", count, err)
	}
}

func TestMetricWritesWithLegacySeriesColumnOrder(t *testing.T) {
	ctx := context.Background()
	opts := Options{Path: filepath.Join(t.TempDir(), "legacy.duckdb")}
	s, err := Open(ctx, opts)
	if err != nil {
		t.Fatal(err)
	}
	// Older databases acquired these columns at the end of the table.
	_, err = s.writer.ExecContext(ctx, `
		ALTER TABLE metric_series DROP COLUMN number_kind;
		ALTER TABLE metric_series DROP COLUMN scope_dropped_attributes_count;
		ALTER TABLE metric_series DROP COLUMN attributes_raw;
		ALTER TABLE metric_series DROP COLUMN scope_attributes_raw;
	`)
	if closeErr := s.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil {
		t.Fatal(err)
	}

	s = openTestStorage(t, opts)
	batch := ConvertMetrics(buildGaugeWithAttrs("load", "svc", 1, time.Now(), map[string]string{"host": "a"}))
	s.writeMetrics(ctx, batch)
	batch.Series[0].Description = "new description"
	s.writeMetrics(ctx, batch)
	var kind, description string
	var raw []byte
	err = s.DB().QueryRowContext(ctx, "SELECT number_kind, description, attributes_raw FROM metric_series").Scan(&kind, &description, &raw)
	if err != nil {
		t.Fatal(err)
	}
	if kind != batch.Series[0].NumberKind || description != batch.Series[0].Description || !bytes.Equal(raw, batch.Series[0].AttributesRaw) {
		t.Fatalf("unexpected series metadata: %q %q %x", kind, description, raw)
	}
}
