package storage

import (
	"context"
	"math"
	"reflect"
	"testing"
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

type mapSpan struct {
	service  string
	trace    byte
	id       byte
	parent   byte
	name     string
	kind     ptrace.SpanKind
	duration time.Duration
	failed   bool
	attrs    map[string]string
	// Linked contexts as {trace, span}.
	links [][2]byte
}

func addMapSpans(s *Storage, start time.Time, spans ...mapSpan) {
	td := ptrace.NewTraces()
	for _, fixture := range spans {
		rs := td.ResourceSpans().AppendEmpty()
		if fixture.service != "" {
			rs.Resource().Attributes().PutStr("service.name", fixture.service)
		}
		span := rs.ScopeSpans().AppendEmpty().Spans().AppendEmpty()
		span.SetTraceID(pcommon.TraceID([16]byte{fixture.trace}))
		span.SetSpanID(pcommon.SpanID([8]byte{fixture.id}))
		if fixture.parent != 0 {
			span.SetParentSpanID(pcommon.SpanID([8]byte{fixture.parent}))
		}
		span.SetName(fixture.name)
		span.SetKind(fixture.kind)
		duration := fixture.duration
		if duration == 0 {
			duration = time.Millisecond
		}
		span.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		span.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(duration)))
		if fixture.failed {
			span.Status().SetCode(ptrace.StatusCodeError)
		}
		for key, value := range fixture.attrs {
			span.Attributes().PutStr(key, value)
		}
		for _, target := range fixture.links {
			link := span.Links().AppendEmpty()
			link.SetTraceID(pcommon.TraceID([16]byte{target[0]}))
			link.SetSpanID(pcommon.SpanID([8]byte{target[1]}))
		}
	}
	s.AddTraces(context.Background(), td)
}

// settled reads the clock once every span stored so far has waited out
// serviceMapSettle.
func settled() time.Time { return time.Now().Add(serviceMapSettle) }

// openMapStorage reads spans as settled: their callees had time to arrive.
func openMapStorage(t *testing.T) *Storage {
	t.Helper()
	return openTestStorage(t, Options{Now: settled})
}

func serviceMap(t *testing.T, s *Storage, from, to time.Time) []ServiceMapEdge {
	t.Helper()
	s.Sync()
	edges, err := s.ServiceMap(context.Background(), from, to, "")
	if err != nil {
		t.Fatal(err)
	}
	return edges
}

func assertServiceMap(t *testing.T, got, want []ServiceMapEdge) {
	t.Helper()
	for i := range got {
		got[i].ServiceMapStats = roundStats(got[i].ServiceMapStats)
		for j := range got[i].Operations {
			got[i].Operations[j].ServiceMapStats = roundStats(got[i].Operations[j].ServiceMapStats)
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("service map mismatch\n got: %+v\nwant: %+v", got, want)
	}
}

// Interpolated percentiles are compared to the microsecond.
func roundStats(stats ServiceMapStats) ServiceMapStats {
	round := func(ms float64) float64 { return math.Round(ms*1000) / 1000 }
	stats.P50Ms, stats.P95Ms, stats.P99Ms = round(stats.P50Ms), round(stats.P95Ms), round(stats.P99Ms)
	return stats
}

// Calls that all took the same time share every percentile.
func flatStats(calls int64, ms float64) ServiceMapStats {
	return ServiceMapStats{Calls: calls, P50Ms: ms, P95Ms: ms, P99Ms: ms}
}

var (
	mapStart = time.Date(2026, 4, 11, 12, 0, 0, 0, time.UTC)
	mapFrom  = mapStart.Add(-time.Hour)
	mapTo    = mapStart.Add(time.Hour)
)

func TestServiceMapCountsOneCallPerCrossServiceChild(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "frontend", trace: 1, id: 1, name: "GET /", kind: ptrace.SpanKindServer},
		// The caller's client span carries the call's figures.
		mapSpan{service: "frontend", trace: 1, id: 2, parent: 1, name: "POST /charge", kind: ptrace.SpanKindClient, duration: 40 * time.Millisecond, failed: true,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
		mapSpan{service: "checkout", trace: 1, id: 3, parent: 2, name: "POST /charge", kind: ptrace.SpanKindServer, duration: 30 * time.Millisecond},
		// Same-service children are not calls.
		mapSpan{service: "checkout", trace: 1, id: 4, parent: 3, name: "validate", kind: ptrace.SpanKindInternal},
	)
	addMapSpans(s, mapStart.Add(time.Second),
		mapSpan{service: "frontend", trace: 2, id: 1, name: "POST /charge", kind: ptrace.SpanKindClient, duration: 20 * time.Millisecond},
		mapSpan{service: "checkout", trace: 2, id: 2, parent: 1, name: "POST /charge", kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond},
	)

	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "frontend", TargetKind: ServiceMapTargetService, Target: "checkout",
		ServiceMapStats: ServiceMapStats{Calls: 2, Errors: 1, P50Ms: 30, P95Ms: 39, P99Ms: 39.8},
		Operations: []ServiceMapOperation{{
			Name: "POST /charge", SpanService: "frontend", SpanKind: "Client",
			ServiceMapStats: ServiceMapStats{Calls: 2, Errors: 1, P50Ms: 30, P95Ms: 39, P99Ms: 39.8},
		}},
	}})
}

func TestServiceMapReadsCalleeSpanWhenCallerIsNotAClient(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "frontend", trace: 1, id: 1, name: "handler", kind: ptrace.SpanKindInternal, duration: 90 * time.Millisecond},
		mapSpan{service: "checkout", trace: 1, id: 2, parent: 1, name: "POST /charge", kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond},
	)

	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "frontend", TargetKind: ServiceMapTargetService, Target: "checkout",
		ServiceMapStats: flatStats(1, 10),
		Operations: []ServiceMapOperation{{
			Name: "POST /charge", SpanService: "checkout", SpanKind: "Server",
			ServiceMapStats: flatStats(1, 10),
		}},
	}})
}

func TestServiceMapNamesRemoteSystemsOfUnansweredClientSpans(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "api", trace: 1, id: 1, name: "GET", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "pay.example.com", "http.request.method": "GET"}},
		// The database identity wins over the address it is reached at.
		mapSpan{service: "api", trace: 1, id: 2, name: "SELECT shop.orders", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"db.system.name": "postgresql", "db.namespace": "shop", "server.address": "db.example.com"}},
		mapSpan{service: "api", trace: 1, id: 3, name: "send orders", kind: ptrace.SpanKindProducer,
			attrs: map[string]string{"messaging.system.name": "kafka", "messaging.destination.name": "orders"}},
		// No attribute names a remote system: no node.
		mapSpan{service: "api", trace: 1, id: 4, name: "call", kind: ptrace.SpanKindClient},
		// Only client and producer spans call out.
		mapSpan{service: "api", trace: 1, id: 5, name: "GET /", kind: ptrace.SpanKindServer,
			attrs: map[string]string{"server.address": "api.example.com"}},
	)

	one := flatStats(1, 1)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "api", TargetKind: ServiceMapTargetAddress, Target: "pay.example.com", ServiceMapStats: one,
			Operations: []ServiceMapOperation{{Name: "GET", SpanService: "api", SpanKind: "Client", ServiceMapStats: one}}},
		{Source: "api", TargetKind: ServiceMapTargetDatabase, Target: "postgresql", TargetDetail: "shop", ServiceMapStats: one,
			Operations: []ServiceMapOperation{{Name: "SELECT shop.orders", SpanService: "api", SpanKind: "Client", ServiceMapStats: one}}},
		// A producer does not wait for whoever reads the message.
		{Source: "api", TargetKind: ServiceMapTargetMessaging, Target: "kafka", TargetDetail: "orders", Async: true, ServiceMapStats: one,
			Operations: []ServiceMapOperation{{Name: "send orders", SpanService: "api", SpanKind: "Producer", ServiceMapStats: one}}},
	})
}

func TestServiceMapWaitsForACalleesSpansBeforeNamingARemoteSystem(t *testing.T) {
	now := time.Now
	s := openTestStorage(t, Options{Now: func() time.Time { return now() }})
	addMapSpans(s, mapStart,
		mapSpan{service: "frontend", trace: 1, id: 1, name: "POST /charge", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
		mapSpan{service: "frontend", trace: 2, id: 1, name: "POST /charge", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
		// An answer counts as soon as it is here.
		mapSpan{service: "checkout", trace: 2, id: 2, parent: 1, name: "POST /charge", kind: ptrace.SpanKindServer},
	)
	answered := ServiceMapEdge{Source: "frontend", TargetKind: ServiceMapTargetService, Target: "checkout", ServiceMapStats: flatStats(1, 1),
		Operations: []ServiceMapOperation{{Name: "POST /charge", SpanService: "frontend", SpanKind: "Client", ServiceMapStats: flatStats(1, 1)}}}
	unanswered := ServiceMapEdge{Source: "frontend", TargetKind: ServiceMapTargetAddress, Target: "checkout.example.com", ServiceMapStats: flatStats(1, 1),
		Operations: []ServiceMapOperation{{Name: "POST /charge", SpanService: "frontend", SpanKind: "Client", ServiceMapStats: flatStats(1, 1)}}}

	// Just stored: checkout's span for trace 1 may still be on its way, so
	// the address is not yet a system that sends none.
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{answered})

	now = settled
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{unanswered, answered})
}

func TestTraceServiceMapWaitsForACalleesSpansToo(t *testing.T) {
	s := openTestStorage(t, Options{})
	addMapSpans(s, mapStart,
		mapSpan{service: "frontend", trace: 1, id: 1, name: "POST /charge", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
	)
	s.Sync()

	got, err := s.TraceServiceMap(context.Background(), traceIDHex(1))
	if err != nil {
		t.Fatal(err)
	}
	assertServiceMap(t, got, []ServiceMapEdge{})
}

func TestServiceMapReadsTheInnermostClientSpan(t *testing.T) {
	s := openMapStorage(t)
	rpc := map[string]string{"rpc.system.name": "grpc", "server.address": "flagd.example.com"}
	addMapSpans(s, mapStart,
		// An RPC client span wraps the HTTP client span that carries it.
		mapSpan{service: "cart", trace: 1, id: 1, name: "flagd/Resolve", kind: ptrace.SpanKindClient, duration: 9 * time.Millisecond, attrs: rpc},
		mapSpan{service: "cart", trace: 1, id: 2, parent: 1, name: "POST", kind: ptrace.SpanKindClient, duration: 7 * time.Millisecond,
			attrs: map[string]string{"server.address": "flagd.example.com"}},
		mapSpan{service: "flagd", trace: 1, id: 3, parent: 2, name: "POST /resolve", kind: ptrace.SpanKindServer},
		// The same wrapping around a system that sends no spans.
		mapSpan{service: "cart", trace: 1, id: 4, name: "flagd/Resolve", kind: ptrace.SpanKindClient, duration: 9 * time.Millisecond, attrs: rpc},
		mapSpan{service: "cart", trace: 1, id: 5, parent: 4, name: "POST", kind: ptrace.SpanKindClient, duration: 7 * time.Millisecond,
			attrs: map[string]string{"server.address": "flagd.example.com"}},
	)

	addMapSpans(s, mapStart,
		// A client child that names nothing (a DNS lookup, a connect) is not
		// the call; its parent still is.
		mapSpan{service: "cart", trace: 2, id: 1, name: "GET", kind: ptrace.SpanKindClient, duration: 7 * time.Millisecond,
			attrs: map[string]string{"server.address": "pay.example.com"}},
		mapSpan{service: "cart", trace: 2, id: 2, parent: 1, name: "dns.lookup", kind: ptrace.SpanKindClient},
	)

	post := ServiceMapOperation{Name: "POST", SpanService: "cart", SpanKind: "Client", ServiceMapStats: flatStats(1, 7)}
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "cart", TargetKind: ServiceMapTargetAddress, Target: "flagd.example.com", ServiceMapStats: flatStats(1, 7),
			Operations: []ServiceMapOperation{post}},
		{Source: "cart", TargetKind: ServiceMapTargetAddress, Target: "pay.example.com", ServiceMapStats: flatStats(1, 7),
			Operations: []ServiceMapOperation{{Name: "GET", SpanService: "cart", SpanKind: "Client", ServiceMapStats: flatStats(1, 7)}}},
		{Source: "cart", TargetKind: ServiceMapTargetService, Target: "flagd", ServiceMapStats: flatStats(1, 7),
			Operations: []ServiceMapOperation{post}},
	})
}

func TestServiceMapCountsACallerSpanOncePerCallee(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		// One message, taken as their parent by three consumers of one service
		// and by one of another.
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer, duration: 2 * time.Millisecond, failed: true},
		mapSpan{service: "shipping", trace: 1, id: 2, parent: 1, name: "process", kind: ptrace.SpanKindConsumer},
		mapSpan{service: "shipping", trace: 1, id: 3, parent: 1, name: "process", kind: ptrace.SpanKindConsumer},
		mapSpan{service: "shipping", trace: 1, id: 4, parent: 1, name: "process", kind: ptrace.SpanKindConsumer},
		mapSpan{service: "billing", trace: 1, id: 5, parent: 1, name: "process", kind: ptrace.SpanKindConsumer},
		// Read from the callee, each receiving span is a call of its own.
		mapSpan{service: "gateway", trace: 2, id: 1, name: "route", kind: ptrace.SpanKindInternal},
		mapSpan{service: "shipping", trace: 2, id: 2, parent: 1, name: "GET /a", kind: ptrace.SpanKindServer},
		mapSpan{service: "shipping", trace: 2, id: 3, parent: 1, name: "GET /a", kind: ptrace.SpanKindServer},
	)

	sent := ServiceMapStats{Calls: 1, Errors: 1, P50Ms: 2, P95Ms: 2, P99Ms: 2}
	send := []ServiceMapOperation{{Name: "send orders", SpanService: "orders", SpanKind: "Producer", ServiceMapStats: sent}}
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "gateway", TargetKind: ServiceMapTargetService, Target: "shipping", ServiceMapStats: flatStats(2, 1),
			Operations: []ServiceMapOperation{{Name: "GET /a", SpanService: "shipping", SpanKind: "Server", ServiceMapStats: flatStats(2, 1)}}},
		{Source: "orders", TargetKind: ServiceMapTargetService, Target: "billing", Async: true, ServiceMapStats: sent, Operations: send},
		{Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: sent, Operations: send},
	})
}

func TestServiceMapKeepsTheDatabaseOverTheRequestThatCarriesIt(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		// A database client that speaks HTTP: its request span names only the host.
		mapSpan{service: "api", trace: 1, id: 1, name: "search products", kind: ptrace.SpanKindClient, duration: 5 * time.Millisecond,
			attrs: map[string]string{"db.system.name": "elasticsearch", "db.namespace": "products"}},
		mapSpan{service: "api", trace: 1, id: 2, parent: 1, name: "POST", kind: ptrace.SpanKindClient, duration: 4 * time.Millisecond,
			attrs: map[string]string{"server.address": "es.example.com"}},
	)

	stats := flatStats(1, 5)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "api", TargetKind: ServiceMapTargetDatabase, Target: "elasticsearch", TargetDetail: "products", ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "search products", SpanService: "api", SpanKind: "Client", ServiceMapStats: stats}},
	}})
}

func TestServiceMapDrawsNoCallFromAServiceToItself(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		// Replicas of one service call each other: the callee's spans are here,
		// so the address is not a system that sends none.
		mapSpan{service: "checkout", trace: 1, id: 1, name: "call", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
		mapSpan{service: "checkout", trace: 1, id: 2, parent: 1, name: "GET /", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout.example.com"}},
		mapSpan{service: "checkout", trace: 1, id: 3, parent: 2, name: "GET /", kind: ptrace.SpanKindServer},
	)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{})
}

func TestServiceMapCallsAMixedAnswerAsynchronous(t *testing.T) {
	s := openMapStorage(t)
	// Whichever span id sorts first, a caller answered by a consumer is one
	// asynchronous call.
	for trace, ids := range map[byte][2]byte{1: {2, 3}, 2: {3, 2}} {
		addMapSpans(s, mapStart,
			mapSpan{service: "a", trace: trace, id: 1, name: "publish", kind: ptrace.SpanKindClient},
			mapSpan{service: "b", trace: trace, id: ids[0], parent: 1, name: "receive", kind: ptrace.SpanKindServer},
			mapSpan{service: "b", trace: trace, id: ids[1], parent: 1, name: "process", kind: ptrace.SpanKindConsumer},
		)
	}
	stats := flatStats(2, 1)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "a", TargetKind: ServiceMapTargetService, Target: "b", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "publish", SpanService: "a", SpanKind: "Client", ServiceMapStats: stats}},
	}})
}

func TestServiceMapFollowsSpanLinksAcrossTraces(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		mapSpan{service: "orders", trace: 2, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		// One batch from one service is one call, however many messages it links.
		mapSpan{service: "shipping", trace: 3, id: 1, name: "process orders", kind: ptrace.SpanKindConsumer, duration: 8 * time.Millisecond,
			links: [][2]byte{{1, 1}, {2, 1}, {9, 9}}},
		// A link to the span's own service is not a call.
		mapSpan{service: "shipping", trace: 3, id: 2, parent: 1, name: "retry", kind: ptrace.SpanKindInternal, links: [][2]byte{{3, 1}}},
	)

	stats := flatStats(1, 8)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "process orders", SpanService: "shipping", SpanKind: "Consumer", ServiceMapStats: stats}},
	}})
}

func TestServiceMapCountsALinkedParentOnce(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer, duration: 2 * time.Millisecond},
		mapSpan{service: "shipping", trace: 1, id: 2, parent: 1, name: "process orders", kind: ptrace.SpanKindConsumer, links: [][2]byte{{1, 1}}},
	)

	stats := flatStats(1, 2)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "send orders", SpanService: "orders", SpanKind: "Producer", ServiceMapStats: stats}},
	}})
}

func TestServiceMapCountsAReceiveLinkedToItsCallersOtherSpansOnce(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer, duration: 2 * time.Millisecond},
		mapSpan{service: "orders", trace: 1, id: 2, name: "send orders", kind: ptrace.SpanKindProducer, duration: 2 * time.Millisecond},
		// A batch: the child of one send, linked to that send and to another
		// of the same service. One receive, already counted as the child.
		mapSpan{service: "shipping", trace: 1, id: 3, parent: 1, name: "process orders", kind: ptrace.SpanKindConsumer,
			links: [][2]byte{{1, 1}, {1, 2}}},
	)
	s.Sync()

	stats := flatStats(1, 2)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "send orders", SpanService: "orders", SpanKind: "Producer", ServiceMapStats: stats}},
	}})
}

func TestServiceMapCountsAMessageOnceWhenItsProcessingLinksBack(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer, duration: 2 * time.Millisecond},
		mapSpan{service: "shipping", trace: 1, id: 2, parent: 1, name: "receive orders", kind: ptrace.SpanKindConsumer},
		// Deeper in the callee, linking back to the send that the receive
		// above already answers.
		mapSpan{service: "shipping", trace: 1, id: 3, parent: 2, name: "process orders", kind: ptrace.SpanKindConsumer,
			links: [][2]byte{{1, 1}}},
	)
	s.Sync()

	stats := flatStats(1, 2)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "send orders", SpanService: "orders", SpanKind: "Producer", ServiceMapStats: stats}},
	}})
}

func TestServiceMapCountsAMessageOnceAcrossWindows(t *testing.T) {
	s := openMapStorage(t)
	// The send and its receive start before the window; the processing that
	// links back to the send starts inside it.
	addMapSpans(s, mapFrom.Add(-time.Minute),
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		mapSpan{service: "shipping", trace: 1, id: 2, parent: 1, name: "receive orders", kind: ptrace.SpanKindConsumer},
	)
	addMapSpans(s, mapStart,
		mapSpan{service: "shipping", trace: 2, id: 1, name: "process orders", kind: ptrace.SpanKindConsumer,
			links: [][2]byte{{1, 1}}},
	)
	s.Sync()

	// Counted in the window of the send, where the receive answers it.
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{})
	if got := serviceMap(t, s, mapFrom.Add(-time.Hour), mapTo); len(got) != 1 || got[0].Calls != 1 {
		t.Fatalf("both windows: %+v", got)
	}
}

func TestServiceMapDrawsALinkedProducerOnceToItsConsumer(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer,
			attrs: map[string]string{"messaging.system.name": "kafka", "messaging.destination.name": "orders"}},
		// The consumer sends spans: the broker is not where the message ends.
		mapSpan{service: "shipping", trace: 2, id: 1, name: "process orders", kind: ptrace.SpanKindConsumer, duration: 3 * time.Millisecond,
			links: [][2]byte{{1, 1}}},
	)
	s.Sync()

	stats := flatStats(1, 3)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "process orders", SpanService: "shipping", SpanKind: "Consumer", ServiceMapStats: stats}},
	}})
}

func TestServiceMapKeepsAConsumersOwnCallToTheBroker(t *testing.T) {
	s := openMapStorage(t)
	kafka := map[string]string{"messaging.system.name": "kafka", "messaging.destination.name": "orders"}
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer, attrs: kafka},
		// A receive is the consumer's own call to the broker, as it is when
		// the send is its parent: only the producer's broker edge gives way
		// to the consumer.
		mapSpan{service: "shipping", trace: 2, id: 1, name: "receive orders", kind: ptrace.SpanKindClient, attrs: kafka,
			links: [][2]byte{{1, 1}}},
	)
	s.Sync()

	one := flatStats(1, 1)
	receive := []ServiceMapOperation{{Name: "receive orders", SpanService: "shipping", SpanKind: "Client", ServiceMapStats: one}}
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: one, Operations: receive},
		{Source: "shipping", TargetKind: ServiceMapTargetMessaging, Target: "kafka", TargetDetail: "orders", ServiceMapStats: one, Operations: receive},
	})
}

func TestServiceMapCountsASpanStoredTwiceOnce(t *testing.T) {
	s := openMapStorage(t)
	spans := []mapSpan{
		{service: "frontend", trace: 1, id: 1, name: "handler", kind: ptrace.SpanKindInternal},
		{service: "checkout", trace: 1, id: 2, parent: 1, name: "POST /charge", kind: ptrace.SpanKindServer},
		{service: "checkout", trace: 1, id: 3, parent: 2, name: "SELECT", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"db.system.name": "postgresql"}},
	}
	// An exporter that retries a batch delivers its spans again; the store
	// keeps the first of each.
	addMapSpans(s, mapStart, spans...)
	addMapSpans(s, mapStart, spans...)

	one := flatStats(1, 1)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "checkout", TargetKind: ServiceMapTargetDatabase, Target: "postgresql", ServiceMapStats: one,
			Operations: []ServiceMapOperation{{Name: "SELECT", SpanService: "checkout", SpanKind: "Client", ServiceMapStats: one}}},
		{Source: "frontend", TargetKind: ServiceMapTargetService, Target: "checkout", ServiceMapStats: one,
			Operations: []ServiceMapOperation{{Name: "POST /charge", SpanService: "checkout", SpanKind: "Server", ServiceMapStats: one}}},
	})
}

func TestServiceMapSkipsUnnamedServices(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{trace: 1, id: 1, name: "GET", kind: ptrace.SpanKindClient, attrs: map[string]string{"server.address": "pay.example.com"}},
		mapSpan{service: "checkout", trace: 1, id: 2, parent: 1, name: "GET /", kind: ptrace.SpanKindServer},
	)
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{})
}

func TestServiceMapWindowsByTraceStart(t *testing.T) {
	s := openMapStorage(t)
	spans := func(trace byte) []mapSpan {
		return []mapSpan{
			{service: "frontend", trace: trace, id: 1, name: "GET", kind: ptrace.SpanKindClient},
			{service: "checkout", trace: trace, id: 2, parent: 1, name: "GET /", kind: ptrace.SpanKindServer},
		}
	}
	addMapSpans(s, mapStart, spans(1)...)
	addMapSpans(s, mapStart.Add(2*time.Hour), spans(2)...)

	if got := serviceMap(t, s, mapFrom, mapTo); len(got) != 1 || got[0].Calls != 1 {
		t.Fatalf("window map = %+v, want one call", got)
	}
	if got := serviceMap(t, s, time.Time{}, time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC)); len(got) != 1 || got[0].Calls != 2 {
		t.Fatalf("unbounded map = %+v, want two calls", got)
	}
}

func TestServiceMapOrdersByCalls(t *testing.T) {
	s := openMapStorage(t)
	client := func(id byte, name, address string) mapSpan {
		return mapSpan{service: "api", trace: 1, id: id, name: name, kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": address}}
	}
	addMapSpans(s, mapStart,
		client(1, "GET", "a.example.com"),
		client(2, "GET", "b.example.com"),
		client(3, "POST", "b.example.com"),
		client(4, "POST", "b.example.com"),
	)

	operation := func(name string, calls int64) ServiceMapOperation {
		return ServiceMapOperation{Name: name, SpanService: "api", SpanKind: "Client", ServiceMapStats: flatStats(calls, 1)}
	}
	assertServiceMap(t, serviceMap(t, s, mapFrom, mapTo), []ServiceMapEdge{
		{Source: "api", TargetKind: ServiceMapTargetAddress, Target: "b.example.com", ServiceMapStats: flatStats(3, 1),
			Operations: []ServiceMapOperation{operation("POST", 2), operation("GET", 1)}},
		{Source: "api", TargetKind: ServiceMapTargetAddress, Target: "a.example.com", ServiceMapStats: flatStats(1, 1),
			Operations: []ServiceMapOperation{operation("GET", 1)}},
	})
}

func TestServiceMapNarrowsToOneServicesCalls(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "frontend", trace: 1, id: 1, name: "GET", kind: ptrace.SpanKindClient},
		mapSpan{service: "checkout", trace: 1, id: 2, parent: 1, name: "GET /", kind: ptrace.SpanKindServer},
		mapSpan{service: "checkout", trace: 1, id: 3, parent: 2, name: "SELECT", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"db.system.name": "postgresql"}},
		mapSpan{service: "catalog", trace: 1, id: 4, name: "GET", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "checkout"}},
	)
	s.Sync()

	got, err := s.ServiceMap(context.Background(), mapFrom, mapTo, "checkout")
	if err != nil {
		t.Fatal(err)
	}
	// Inbound and outbound calls of the service; an address that merely
	// spells its name is another service's remote system.
	want := [][2]string{{"checkout", "postgresql"}, {"frontend", "checkout"}}
	pairs := make([][2]string, len(got))
	for i, edge := range got {
		pairs[i] = [2]string{edge.Source, edge.Target}
	}
	if !reflect.DeepEqual(pairs, want) {
		t.Fatalf("edges = %v, want %v", pairs, want)
	}
}

func TestTraceServiceMapCoversOneTrace(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		mapSpan{service: "frontend", trace: 2, id: 1, name: "GET", kind: ptrace.SpanKindClient},
		mapSpan{service: "checkout", trace: 2, id: 2, parent: 1, name: "GET /", kind: ptrace.SpanKindServer},
		// The producer lives in another trace; its service still appears.
		mapSpan{service: "shipping", trace: 3, id: 1, name: "process orders", kind: ptrace.SpanKindConsumer, links: [][2]byte{{1, 1}}},
	)
	s.Sync()

	got, err := s.TraceServiceMap(context.Background(), traceIDHex(3))
	if err != nil {
		t.Fatal(err)
	}
	stats := flatStats(1, 1)
	assertServiceMap(t, got, []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "process orders", SpanService: "shipping", SpanKind: "Consumer", ServiceMapStats: stats}},
	}})
}

func TestTraceServiceMapShowsWhoLinkedToTheTrace(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		mapSpan{service: "shipping", trace: 3, id: 1, name: "process orders", kind: ptrace.SpanKindConsumer, duration: 4 * time.Millisecond,
			links: [][2]byte{{1, 1}}},
		// Calls of the linking trace itself stay out of the producer's map.
		mapSpan{service: "shipping", trace: 3, id: 2, parent: 1, name: "GET", kind: ptrace.SpanKindClient,
			attrs: map[string]string{"server.address": "pay.example.com"}},
	)
	s.Sync()

	got, err := s.TraceServiceMap(context.Background(), traceIDHex(1))
	if err != nil {
		t.Fatal(err)
	}
	stats := flatStats(1, 4)
	assertServiceMap(t, got, []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: stats,
		Operations: []ServiceMapOperation{{Name: "process orders", SpanService: "shipping", SpanKind: "Consumer", ServiceMapStats: stats}},
	}})
}

func TestTraceServiceMapLeavesOutAConsumersOtherTraces(t *testing.T) {
	s := openMapStorage(t)
	addMapSpans(s, mapStart,
		mapSpan{service: "orders", trace: 1, id: 1, name: "send orders", kind: ptrace.SpanKindProducer},
		mapSpan{service: "billing", trace: 2, id: 1, name: "send invoices", kind: ptrace.SpanKindProducer},
		// One batch reads messages of two traces.
		mapSpan{service: "shipping", trace: 3, id: 1, name: "process batch", kind: ptrace.SpanKindConsumer,
			links: [][2]byte{{1, 1}, {2, 1}}},
	)
	s.Sync()

	got, err := s.TraceServiceMap(context.Background(), traceIDHex(1))
	if err != nil {
		t.Fatal(err)
	}
	one := flatStats(1, 1)
	assertServiceMap(t, got, []ServiceMapEdge{{
		Source: "orders", TargetKind: ServiceMapTargetService, Target: "shipping", Async: true, ServiceMapStats: one,
		Operations: []ServiceMapOperation{{Name: "process batch", SpanService: "shipping", SpanKind: "Consumer", ServiceMapStats: one}},
	}})

	// The consumer's own trace shows every producer it read from.
	got, err = s.TraceServiceMap(context.Background(), traceIDHex(3))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("consumer trace: got %d edges, want 2: %+v", len(got), got)
	}
}

func traceIDHex(first byte) string {
	return pcommon.TraceID([16]byte{first}).String()
}
