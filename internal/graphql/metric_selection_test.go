package graphql_test

import (
	"context"
	"encoding/json"
	"testing"

	otelopgraphql "github.com/mashiro/otelop/internal/graphql"
)

func TestMetricsOnlyComputesSelectedSummaryStats(t *testing.T) {
	for _, tc := range []struct {
		name, selection, fragment string
		stats                     bool
	}{
		{"names", "name unit", "", false},
		{"count", "pointCount", "", true},
		{"value", "latestValue", "", true},
		{"aliased_fragment", "...Stats", "fragment Stats on Metric { n: pointCount v: latestValue }", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := seedStorage(t)
			rec := installSpanRecorder(t)
			schema := otelopgraphql.MustNewSchema(s, testRuntime())
			response := schema.Exec(context.Background(), `{ metrics { items { `+tc.selection+` } } } `+tc.fragment, "", nil)
			if len(response.Errors) > 0 {
				t.Fatal(response.Errors)
			}
			var data struct {
				Metrics struct{ Items []map[string]any }
			}
			if err := json.Unmarshal(response.Data, &data); err != nil {
				t.Fatal(err)
			}
			if len(data.Metrics.Items) != 1 {
				t.Fatalf("items = %s", response.Data)
			}
			for key, value := range data.Metrics.Items[0] {
				if (key == "pointCount" || key == "n") && value != float64(3) {
					t.Errorf("count = %v", value)
				}
				if (key == "latestValue" || key == "v") && value != 2.5 {
					t.Errorf("value = %v", value)
				}
			}
			calls := 0
			for _, span := range rec.Ended() {
				if span.Name() == "storage.populateMetricSummaryStats" {
					calls++
				}
			}
			want := 0
			if tc.stats {
				want = 1
			}
			if calls != want {
				t.Fatalf("summary computations = %d, want %d", calls, want)
			}
		})
	}
}
