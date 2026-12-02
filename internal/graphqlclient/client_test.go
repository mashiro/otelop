package graphqlclient

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mashiro/otelop/internal/daemon"
)

func TestEndpoint(t *testing.T) {
	for _, base := range []string{
		"http://localhost:4319",
		"http://localhost:4319/",
		"http://localhost:4319/graphql",
		"http://localhost:4319/graphql/",
	} {
		got, err := Endpoint(base)
		if err != nil || got != "http://localhost:4319/graphql" {
			t.Errorf("Endpoint(%q) = %q, %v", base, got, err)
		}
	}
	for base, want := range map[string]string{
		"https://otelop.example.com/team/": "https://otelop.example.com/team/graphql",
		"http://graphql":                   "http://graphql/graphql",
		"http://graphql/":                  "http://graphql/graphql",
		"http://graphql:4319/graphql":      "http://graphql:4319/graphql",
	} {
		if got, err := Endpoint(base); err != nil || got != want {
			t.Errorf("Endpoint(%q) = %q, %v; want %q", base, got, err, want)
		}
	}
	for _, base := range []string{"127.0.0.1:4319", "localhost:4319", "ftp://otelop.example.com", "http://", "/graphql"} {
		if got, err := Endpoint(base); err == nil || !strings.Contains(err.Error(), "http://host:port") {
			t.Errorf("Endpoint(%q) = %q, %v; want a format error", base, got, err)
		}
	}
	for _, base := range []string{
		"https://otelop.example.com/?token=abc",
		"https://otelop.example.com/#top",
		"https://user:secret@otelop.example.com/?x=1",
		"ftp://user:secret@otelop.example.com",
		"http://user:secret@otelop.example.com:port",
	} {
		got, err := Endpoint(base)
		if err == nil {
			t.Errorf("Endpoint(%q) = %q, want an error", base, got)
		} else if strings.Contains(err.Error(), "secret") {
			t.Errorf("Endpoint(%q) error shows the password: %v", base, err)
		}
	}
}

func TestResolveEndpoint(t *testing.T) {
	local := func(meta *daemon.Metadata, running bool) func() (*daemon.Metadata, bool, error) {
		return func() (*daemon.Metadata, bool, error) { return meta, running, nil }
	}
	unused := func() (*daemon.Metadata, bool, error) {
		t.Error("local instance looked up although a base URL was given")
		return nil, false, nil
	}

	if got, err := ResolveEndpoint("http://otelop.example.com:9000/", unused); err != nil || got != "http://otelop.example.com:9000/graphql" {
		t.Errorf("with base URL = %q, %v", got, err)
	}
	for listen, want := range map[string]string{
		"127.0.0.1:14319": "http://127.0.0.1:14319/graphql",
		":4319":           "http://localhost:4319/graphql",
		"[::1]:4319":      "http://[::1]:4319/graphql",
	} {
		got, err := ResolveEndpoint("", local(&daemon.Metadata{HTTPAddr: listen}, true))
		if err != nil || got != want {
			t.Errorf("local %q = %q, %v; want %q", listen, got, err, want)
		}
	}
	for name, lookup := range map[string]func() (*daemon.Metadata, bool, error){
		"no metadata":    local(nil, false),
		"stale metadata": local(&daemon.Metadata{HTTPAddr: ":4319"}, false),
	} {
		if _, err := ResolveEndpoint("", lookup); err == nil || !strings.Contains(err.Error(), "--url") {
			t.Errorf("%s: error = %v, want a hint to pass --url", name, err)
		}
	}
}

func TestPost(t *testing.T) {
	var body, contentType string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body, contentType = string(raw), r.Header.Get("Content-Type")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":{}}`)
	}))
	defer server.Close()

	response, err := Post(context.Background(), server.URL, "{ a }", map[string]any{"n": int64(1)})
	if err != nil {
		t.Fatalf("Post: %v", err)
	}
	if string(response) != `{"data":{}}` {
		t.Errorf("response = %q", response)
	}
	if want := `{"query":"{ a }","variables":{"n":1}}`; body != want {
		t.Errorf("request body = %s, want %s", body, want)
	}
	if contentType != "application/json" {
		t.Errorf("Content-Type = %q", contentType)
	}

	if _, err := Post(context.Background(), server.URL, "{ a }", nil); err != nil {
		t.Fatalf("Post without variables: %v", err)
	}
	if want := `{"query":"{ a }"}`; body != want {
		t.Errorf("request body = %s, want %s", body, want)
	}
}

func TestPostReportsHTTPFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "query too large", http.StatusRequestEntityTooLarge)
	}))
	defer server.Close()

	_, err := Post(context.Background(), server.URL, "{ a }", nil)
	if err == nil || !strings.Contains(err.Error(), "413") || !strings.Contains(err.Error(), "query too large") {
		t.Errorf("error = %v, want the status and body", err)
	}
}

func TestPostRejectsNonJSONResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, "<!doctype html><html>app</html>")
	}))
	defer server.Close()

	response, err := Post(context.Background(), server.URL, "{ a }", nil)
	if err == nil || !strings.Contains(err.Error(), "not a GraphQL endpoint") {
		t.Errorf("error = %v, want it to say the URL is not a GraphQL endpoint", err)
	}
	if response != nil {
		t.Errorf("response = %q, want none", response)
	}
}

func TestPostRedactsPasswordInErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
	}))
	defer server.Close()
	endpoint := strings.Replace(server.URL, "http://", "http://user:secret@", 1)

	_, err := Post(context.Background(), endpoint, "{ a }", nil)
	if err == nil || strings.Contains(err.Error(), "secret") || !strings.Contains(err.Error(), "not a GraphQL endpoint") {
		t.Errorf("error = %v, want the endpoint without its password", err)
	}
}

func TestPostReportsRedirect(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://otelop.example.com/graphql", http.StatusMovedPermanently)
	}))
	defer server.Close()

	_, err := Post(context.Background(), server.URL, "{ a }", nil)
	if err == nil || !strings.Contains(err.Error(), "redirects to https://otelop.example.com/graphql") {
		t.Errorf("error = %v, want the redirect target", err)
	}
}

func TestLocalEndpoint(t *testing.T) {
	for listen, want := range map[string]string{
		"127.0.0.1:14319": "http://127.0.0.1:14319/graphql",
		":4319":           "http://localhost:4319/graphql",
		"[::1]:4319":      "http://[::1]:4319/graphql",
	} {
		if got, err := LocalEndpoint(listen); err != nil || got != want {
			t.Errorf("LocalEndpoint(%q) = %q, %v; want %q", listen, got, err, want)
		}
	}
	if got, err := LocalEndpoint("invalid"); err == nil {
		t.Errorf("LocalEndpoint(invalid) = %q, want an error", got)
	}
}

func TestQuery(t *testing.T) {
	respond := func(body string) *httptest.Server {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, body)
		}))
		t.Cleanup(server.Close)
		return server
	}
	type data struct {
		Status struct {
			Version string `json:"version"`
		} `json:"status"`
	}

	var got data
	server := respond(`{"data":{"status":{"version":"v1.2.3"}}}`)
	if err := Query(context.Background(), server.URL, "{ status { version } }", nil, &got); err != nil {
		t.Fatalf("Query: %v", err)
	}
	if got.Status.Version != "v1.2.3" {
		t.Errorf("version = %q, want v1.2.3", got.Status.Version)
	}

	server = respond(`{"errors":[{"message":"boom"}],"data":{"status":{"version":"v1.2.3"}}}`)
	if err := Query(context.Background(), server.URL, "{ status { version } }", nil, &data{}); err == nil || err.Error() != "graphql: boom" {
		t.Errorf("error = %v, want graphql: boom", err)
	}

	server = respond(`{"data":{"status":"not an object"}}`)
	if err := Query(context.Background(), server.URL, "{ status { version } }", nil, &data{}); err == nil || !strings.Contains(err.Error(), "decode graphql response") {
		t.Errorf("error = %v, want a decode error", err)
	}
}

func TestResponseError(t *testing.T) {
	if err := ResponseError([]byte(`{"data":{"a":1}}`)); err != nil {
		t.Errorf("unexpected error: %v", err)
	}
	err := ResponseError([]byte(`{"errors":[{"message":"first"},{"message":"second"}],"data":null}`))
	if err == nil || err.Error() != "graphql: first; second" {
		t.Errorf("error = %v", err)
	}
	if err := ResponseError([]byte("not json")); err == nil {
		t.Error("want a decode error for a non-JSON body")
	}
}
