package storage

import (
	"context"
	"encoding/json"
	"slices"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/plog"
	"go.opentelemetry.io/collector/pdata/pmetric"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

type serviceFixtureResource map[string]string

func (r serviceFixtureResource) apply(attrs pcommon.Map) {
	for key, value := range r {
		attrs.PutStr(key, value)
	}
}

func serviceResource(service, language string) serviceFixtureResource {
	r := serviceFixtureResource{}
	if service != "" {
		r["service.name"] = service
	}
	if language != "" {
		r["telemetry.sdk.language"] = language
	}
	return r
}

func addServiceSpan(s *Storage, resource serviceFixtureResource, traceID, spanID, parentID byte, start time.Time) {
	td := ptrace.NewTraces()
	rs := td.ResourceSpans().AppendEmpty()
	resource.apply(rs.Resource().Attributes())
	span := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
	span.SetTraceID(pcommon.TraceID([16]byte{traceID}))
	span.SetSpanID(pcommon.SpanID([8]byte{spanID}))
	if parentID != 0 {
		span.SetParentSpanID(pcommon.SpanID([8]byte{parentID}))
	}
	span.SetName("op")
	span.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
	span.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(time.Millisecond)))
	s.AddTraces(context.Background(), td)
}

func addServiceLog(s *Storage, resource serviceFixtureResource, ts time.Time) {
	ld := plog.NewLogs()
	rl := ld.ResourceLogs().AppendEmpty()
	resource.apply(rl.Resource().Attributes())
	rl.ScopeLogs().AppendEmpty().LogRecords().AppendEmpty().SetTimestamp(pcommon.NewTimestampFromTime(ts))
	s.AddLogs(context.Background(), ld)
}

func addServiceGauge(s *Storage, resource serviceFixtureResource, name, worker string, ts time.Time) {
	md := pmetric.NewMetrics()
	rm := md.ResourceMetrics().AppendEmpty()
	resource.apply(rm.Resource().Attributes())
	m := rm.ScopeMetrics().AppendEmpty().Metrics().AppendEmpty()
	m.SetName(name)
	dp := m.SetEmptyGauge().DataPoints().AppendEmpty()
	dp.SetTimestamp(pcommon.NewTimestampFromTime(ts))
	dp.SetIntValue(1)
	dp.Attributes().PutStr("worker", worker)
	s.AddMetrics(context.Background(), md)
}

// Metric series lifetimes (first_seen/last_seen) are ingestion times, which
// the metrics list's window overlap uses, so the window brackets now.
func TestServicesSummarizesEachRetainedService(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	from := time.Now().UTC().Truncate(time.Second).Add(-30 * time.Minute)
	to := from.Add(time.Hour)
	before, inside, after := from.Add(-time.Minute), from.Add(time.Minute), to.Add(time.Minute)

	apiGo := serviceResource("api", "go")
	apiGo["host.name"] = "a"
	apiGoB := serviceResource("api", "go")
	apiGoB["host.name"] = "b"
	apiPython := serviceResource("api", "python")
	web := serviceResource("web", "nodejs")

	// api: three traces start inside the window — one on two api resources,
	// one rooted in web — and one trace starts before the window.
	addServiceSpan(s, apiGo, 1, 1, 0, inside)
	addServiceSpan(s, apiGoB, 1, 2, 1, inside.Add(time.Second))
	addServiceSpan(s, web, 2, 3, 0, inside)
	addServiceSpan(s, apiPython, 2, 4, 3, inside.Add(time.Second))
	addServiceSpan(s, apiGo, 3, 5, 0, inside)
	addServiceSpan(s, apiGo, 4, 6, 0, before)
	addServiceSpan(s, apiGo, 4, 7, 6, inside)
	addServiceSpan(s, serviceResource("", "go"), 5, 8, 0, inside)

	addServiceLog(s, apiGo, inside)
	addServiceLog(s, apiGoB, inside)
	addServiceLog(s, apiGo, before)
	addServiceLog(s, serviceResource("worker", ""), inside)
	addServiceLog(s, serviceResource("worker", ""), to)

	// Two series of one metric count once. Point timestamps do not matter:
	// every series was ingested inside the window.
	addServiceGauge(s, apiGo, "requests", "1", inside)
	addServiceGauge(s, apiGoB, "requests", "2", inside)
	addServiceGauge(s, apiGo, "memory", "1", before)
	addServiceGauge(s, apiGo, "late", "1", after)

	// Data only outside the window still lists the service.
	addServiceGauge(s, serviceResource("idle", "rust"), "uptime", "1", before)
	s.Sync()

	got, err := s.Services(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	language := func(v string) *string { return &v }
	lastSeen := func(ts time.Time) *time.Time { return &ts }
	want := []ServiceSummary{
		{Name: "api", SDKLanguage: language("go"), TraceCount: 3, LogCount: 2, MetricCount: 3, LastSeen: lastSeen(after)},
		{Name: "idle", SDKLanguage: language("rust"), MetricCount: 1, LastSeen: lastSeen(before)},
		{Name: "web", SDKLanguage: language("nodejs"), TraceCount: 1, LastSeen: lastSeen(inside.Add(time.Millisecond))},
		{Name: "worker", LogCount: 1, LastSeen: lastSeen(to)},
	}
	assertServiceSummaries(t, got, want)
	assertServiceCountsMatchLists(t, s, got, from, to)

	// A window without any data still lists every retained service.
	pastFrom, pastTo := from.Add(-2*time.Hour), from.Add(-time.Hour)
	got, err = s.Services(ctx, pastFrom, pastTo)
	if err != nil {
		t.Fatal(err)
	}
	for i := range want {
		want[i].TraceCount, want[i].LogCount, want[i].MetricCount = 0, 0, 0
	}
	assertServiceSummaries(t, got, want)
	assertServiceCountsMatchLists(t, s, got, pastFrom, pastTo)

	if err := s.Clear(ctx); err != nil {
		t.Fatal(err)
	}
	got, err = s.Services(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Fatalf("Services() after Clear = %+v, want none", got)
	}
}

// The lists match service_name:"X" case-insensitively, so the summaries do too.
func TestServicesCountsFollowCaseInsensitiveServiceFilter(t *testing.T) {
	s := openTestStorage(t, Options{})
	ctx := context.Background()
	from := time.Now().UTC().Add(-30 * time.Minute)
	to := from.Add(time.Hour)
	inside := from.Add(time.Minute)

	addServiceSpan(s, serviceResource("api", ""), 1, 1, 0, inside)
	addServiceSpan(s, serviceResource("API", ""), 1, 2, 1, inside)
	addServiceSpan(s, serviceResource("API", ""), 2, 3, 0, inside)
	addServiceLog(s, serviceResource("api", ""), inside)
	addServiceLog(s, serviceResource("API", ""), inside)
	addServiceGauge(s, serviceResource("api", ""), "requests", "1", inside)
	addServiceGauge(s, serviceResource("API", ""), "requests", "1", inside)
	s.Sync()

	got, err := s.Services(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	// One trace spans both services, and each service filter matches both names.
	counts, err := s.SignalCounts(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	if counts != (SignalCounts{TraceCount: 2, LogCount: 2, MetricCount: 2}) {
		t.Fatalf("unfiltered counts = %+v, want 2/2/2", counts)
	}
	names := make([]string, len(got))
	for i, summary := range got {
		names[i] = summary.Name
		if summary.TraceCount != 2 || summary.LogCount != 2 || summary.MetricCount != 2 {
			t.Errorf("%s counts = %d/%d/%d, want 2/2/2", summary.Name, summary.TraceCount, summary.LogCount, summary.MetricCount)
		}
	}
	if want := []string{"API", "api"}; !slices.Equal(names, want) {
		t.Fatalf("names = %v, want %v", names, want)
	}
	assertServiceCountsMatchLists(t, s, got, from, to)
}

func assertServiceSummaries(t *testing.T, got, want []ServiceSummary) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("Services() = %+v, want %+v", got, want)
	}
	for i := range want {
		g, w := got[i], want[i]
		if g.Name != w.Name || g.TraceCount != w.TraceCount || g.LogCount != w.LogCount || g.MetricCount != w.MetricCount {
			t.Errorf("summary %d = %+v, want %+v", i, g, w)
		}
		if (g.SDKLanguage == nil) != (w.SDKLanguage == nil) || g.SDKLanguage != nil && *g.SDKLanguage != *w.SDKLanguage {
			t.Errorf("%s sdkLanguage = %v, want %v", w.Name, g.SDKLanguage, w.SDKLanguage)
		}
		if (g.LastSeen == nil) != (w.LastSeen == nil) || g.LastSeen != nil && !g.LastSeen.Equal(*w.LastSeen) {
			t.Errorf("%s lastSeen = %v, want %v", w.Name, g.LastSeen, w.LastSeen)
		}
	}
}

// assertServiceCountsMatchLists pins the counts to the list queries the UI
// runs for the same scope, rather than to a re-derivation of their rules.
func assertServiceCountsMatchLists(t *testing.T, s *Storage, got []ServiceSummary, from, to time.Time) {
	t.Helper()
	ctx := context.Background()
	for _, summary := range got {
		quoted, _ := json.Marshal(summary.Name)
		search := "service_name:" + string(quoted)
		traces, _, err := s.TracesPage(ctx, from, to, nil, 0, search)
		if err != nil {
			t.Fatal(err)
		}
		logs, _, err := s.LogsPage(ctx, from, to, nil, 0, search)
		if err != nil {
			t.Fatal(err)
		}
		metrics, _, err := s.MetricsPageSearch(ctx, from, to, nil, 0, search, true)
		if err != nil {
			t.Fatal(err)
		}
		if int(summary.TraceCount) != len(traces) || int(summary.LogCount) != len(logs) || int(summary.MetricCount) != len(metrics) {
			t.Errorf("%s counts = %d/%d/%d, lists show %d/%d/%d", summary.Name,
				summary.TraceCount, summary.LogCount, summary.MetricCount, len(traces), len(logs), len(metrics))
		}
	}
}

func TestServicesAcceptsUnboundedWindow(t *testing.T) {
	s := openTestStorage(t, Options{})
	addServiceLog(s, serviceResource("api", ""), time.Now())
	s.Sync()
	got, err := s.Services(context.Background(), time.Time{}, time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].LogCount != 1 {
		t.Fatalf("Services() = %+v, want api with one log", got)
	}
}
