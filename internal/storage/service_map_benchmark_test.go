package storage

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

// Synthetic spans over a week: ten per trace, where a frontend server span
// calls a checkout server span through a client span, and checkout makes
// database calls. The whole window is read, the map's worst case.
func BenchmarkServiceMap(b *testing.B) {
	for _, n := range []int{100_000, 1_000_000} {
		b.Run(fmt.Sprintf("spans_%d", n), func(b *testing.B) {
			ctx := context.Background()
			s, err := Open(ctx, Options{Path: filepath.Join(b.TempDir(), "traces.duckdb"), Retention: 30 * 24 * time.Hour, MaxSize: 16 << 30, Now: settled})
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() { _ = s.Close() })
			from := time.Now().UTC().Add(-7 * 24 * time.Hour).Truncate(time.Second)
			to := from.Add(7 * 24 * time.Hour)
			if _, err = s.writer.ExecContext(ctx, `INSERT INTO resources VALUES
				(1,'frontend','',0,'{"service.name":"frontend"}',''::BLOB),
				(2,'checkout','',0,'{"service.name":"checkout"}',''::BLOB)`); err != nil {
				b.Fatal(err)
			}
			step := int64(7*24*time.Hour) / int64(n)
			_, err = s.writer.ExecContext(ctx, `INSERT INTO spans (trace_id,span_id,parent_span_id,name,kind,start_ts,end_ts,status_code,status_message,attributes,events,resource_hash,ingested_at)
				SELECT printf('%032x',i//10),printf('%016x',i),
					CASE i%10 WHEN 0 THEN '' WHEN 1 THEN printf('%016x',i-1) WHEN 2 THEN printf('%016x',i-1) ELSE printf('%016x',(i//10)*10+2) END,
					CASE i%10 WHEN 0 THEN 'GET /cart' WHEN 1 THEN 'POST /charge' WHEN 2 THEN 'POST /charge' ELSE printf('SELECT table_%d',i%50) END,
					CASE i%10 WHEN 0 THEN 'Server' WHEN 1 THEN 'Client' WHEN 2 THEN 'Server' ELSE 'Client' END,
					make_timestamp_ns(?+i*?),make_timestamp_ns(?+i*?+1000000+(i%97)*10000),
					CASE WHEN i%100=0 THEN 'Error' ELSE 'Ok' END,'',
					CASE WHEN i%10>2 THEN json_object('db.system.name','postgresql','db.namespace','shop','server.address','db.example.com','db.query.text','SELECT 1')
						ELSE json_object('http.request.method','POST','server.address','checkout.example.com','url.path','/charge') END,
					'[]',CASE WHEN i%10<2 THEN 1 ELSE 2 END,make_timestamp_ns(?+i*?) FROM range(?) rows(i)`,
				from.UnixNano(), step, from.UnixNano(), step, from.UnixNano(), step, n)
			if err != nil {
				b.Fatal(err)
			}
			// Every trace links to the one before it, between spans of one
			// service: no edge comes of it, but the links are followed.
			if _, err = s.writer.ExecContext(ctx, `INSERT INTO span_links
				SELECT printf('%032x',t),printf('%016x',t*10+2),0,printf('%032x',t-1),printf('%016x',(t-1)*10+2),'',0,NULL,0
				FROM range(1, ?) rows(t)`, n/10); err != nil {
				b.Fatal(err)
			}
			if err = s.rebuildAllTraceSummaries(ctx); err != nil {
				b.Fatal(err)
			}
			if _, err = s.writer.ExecContext(ctx, "CHECKPOINT"); err != nil {
				b.Fatal(err)
			}
			b.Run("window", func(b *testing.B) {
				for range b.N {
					edges, err := s.ServiceMap(ctx, from, to, "")
					if err != nil {
						b.Fatal(err)
					}
					if len(edges) != 2 || edges[0].Calls != int64(n/10*7) || edges[1].Calls != int64(n/10) {
						b.Fatalf("edges = %+v", edges)
					}
				}
			})
			b.Run("narrow_window", func(b *testing.B) {
				start := from.Add(time.Duration(n/20) * time.Duration(step))
				for range b.N {
					edges, err := s.ServiceMap(ctx, start, start.Add(time.Duration(step)), "")
					if err != nil {
						b.Fatal(err)
					}
					if len(edges) != 2 || edges[0].Calls != 7 || edges[1].Calls != 1 {
						b.Fatalf("edges = %+v", edges)
					}
				}
			})
			// One trace of ten spans: the cost must not follow the store's size.
			b.Run("trace", func(b *testing.B) {
				for range b.N {
					edges, err := s.TraceServiceMap(ctx, fmt.Sprintf("%032x", n/20))
					if err != nil {
						b.Fatal(err)
					}
					if len(edges) != 2 || edges[0].Calls != 7 || edges[1].Calls != 1 {
						b.Fatalf("edges = %+v", edges)
					}
				}
			})
		})
	}
}
