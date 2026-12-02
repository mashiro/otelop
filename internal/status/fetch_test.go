package status

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFetch(t *testing.T) {
	var path string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":{"status":{"version":"v1.2.3","httpAddr":":4319","config":{"traceCount":3}}}}`)
	}))
	defer server.Close()

	payload, err := Fetch(context.Background(), strings.TrimPrefix(server.URL, "http://"))
	if err != nil {
		t.Fatalf("Fetch: %v", err)
	}
	if path != "/graphql" {
		t.Errorf("request path = %q, want /graphql", path)
	}
	if payload.Version != "v1.2.3" || payload.HTTPAddr != ":4319" || payload.Config.TraceCount != 3 {
		t.Errorf("payload = %+v", payload)
	}
}

func TestFetchReportsGraphQLErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"errors":[{"message":"boom"}],"data":null}`)
	}))
	defer server.Close()

	if _, err := Fetch(context.Background(), strings.TrimPrefix(server.URL, "http://")); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Errorf("error = %v, want the GraphQL error", err)
	}
}
