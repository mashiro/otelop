package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

type graphqlRequest struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables"`
}

// queryTestServer records the request it receives and answers with response.
func queryTestServer(t *testing.T, response string) (*httptest.Server, *graphqlRequest, *string) {
	t.Helper()
	received := &graphqlRequest{}
	path := new(string)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*path = r.URL.Path
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read request body: %v", err)
		}
		decoder := json.NewDecoder(bytes.NewReader(body))
		decoder.UseNumber()
		if err := decoder.Decode(received); err != nil {
			t.Errorf("decode request body: %v\n%s", err, body)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, response)
	}))
	t.Cleanup(server.Close)
	return server, received, path
}

func runQueryApp(stdin string, args ...string) (string, error) {
	app := newApp("test-version")
	var out, errOut bytes.Buffer
	app.Writer = &out
	app.ErrWriter = &errOut
	app.Reader = strings.NewReader(stdin)
	err := app.Run(context.Background(), append([]string{"otelop", "query"}, args...))
	return out.String(), err
}

func TestQueryCommandSendsQueryAndVariables(t *testing.T) {
	server, received, path := queryTestServer(t, `{"data":{"ok":true}}`)

	out, err := runQueryApp("",
		"query ($search: String) { traces(search: $search) { items { traceId } } }",
		"-f", `search=service.name="checkout" status=error, a,b`,
		"-f", "from=2026-12-02T12:00:00Z",
		"-f", "code=500",
		"-F", "limit=20",
		"-F", "to=2026-12-02T12:15:00Z",
		"-F", "flag=true",
		"-F", "off=false",
		"-F", "nothing=null",
		"-F", "groupBy[]=service.name",
		"-F", "groupBy[]=http.route",
		"-F", "empty[]",
		"--url", server.URL+"/",
	)
	if err != nil {
		t.Fatalf("run query: %v", err)
	}
	if *path != "/graphql" {
		t.Errorf("request path = %q, want /graphql", *path)
	}
	if want := "query ($search: String) { traces(search: $search) { items { traceId } } }"; received.Query != want {
		t.Errorf("query = %q, want %q", received.Query, want)
	}
	want := map[string]any{
		"search":  `service.name="checkout" status=error, a,b`,
		"from":    "2026-12-02T12:00:00Z",
		"code":    "500",
		"limit":   json.Number("20"),
		"to":      "2026-12-02T12:15:00Z",
		"flag":    true,
		"off":     false,
		"nothing": nil,
		"groupBy": []any{"service.name", "http.route"},
		"empty":   []any{},
	}
	if !reflect.DeepEqual(received.Variables, want) {
		t.Errorf("variables = %#v\nwant %#v", received.Variables, want)
	}
	if strings.TrimSpace(out) != `{"data":{"ok":true}}` {
		t.Errorf("output = %q", out)
	}
}

func TestQueryCommandReadsQueryFromStdin(t *testing.T) {
	server, received, _ := queryTestServer(t, `{"data":{}}`)

	if _, err := runQueryApp("{ status { version } }\n", "-", "--url", server.URL); err != nil {
		t.Fatalf("run query: %v", err)
	}
	if received.Query != "{ status { version } }\n" {
		t.Errorf("query = %q", received.Query)
	}
	if received.Variables != nil {
		t.Errorf("variables = %#v, want none", received.Variables)
	}
}

func TestQueryCommandReadsFieldFromFile(t *testing.T) {
	server, received, _ := queryTestServer(t, `{"data":{}}`)
	file := filepath.Join(t.TempDir(), "search.txt")
	if err := os.WriteFile(file, []byte("it's \"quoted\""), 0o600); err != nil {
		t.Fatal(err)
	}

	if _, err := runQueryApp("from stdin",
		"query ($a: String, $b: String) { logs(search: $a) { items { body } } }",
		"-F", "a=@"+file, "-F", "b=@-", "-f", "c=@literal", "--url", server.URL,
	); err != nil {
		t.Fatalf("run query: %v", err)
	}
	want := map[string]any{"a": "it's \"quoted\"", "b": "from stdin", "c": "@literal"}
	if !reflect.DeepEqual(received.Variables, want) {
		t.Errorf("variables = %#v\nwant %#v", received.Variables, want)
	}
}

func TestQueryCommandReportsGraphQLErrors(t *testing.T) {
	response := `{"errors":[{"message":"Cannot query field \"nope\""}],"data":null}`
	server, _, _ := queryTestServer(t, response)

	out, err := runQueryApp("", "{ nope }", "--url", server.URL)
	if err == nil || !strings.Contains(err.Error(), `Cannot query field "nope"`) {
		t.Errorf("error = %v, want the GraphQL error message", err)
	}
	if strings.TrimSpace(out) != response {
		t.Errorf("output = %q, want the response body", out)
	}
}

func TestQueryCommandRejectsInvalidInput(t *testing.T) {
	server, _, _ := queryTestServer(t, `{"data":{}}`)
	for name, tc := range map[string]struct {
		stdin string
		args  []string
		want  string
	}{
		"no query":           {stdin: "{ a }", args: []string{"-F", "x=@-", "--url", server.URL}, want: "query is required"},
		"empty query":        {args: []string{"-", "--url", server.URL}, want: "empty"},
		"url without scheme": {args: []string{"{ a }", "--url", "127.0.0.1:4319"}, want: "http://host:port"},
		"two queries":        {args: []string{"{ a }", "{ b }", "--url", server.URL}, want: "one query"},
		"invalid variable":   {args: []string{"{ a }", "-f", "name", "--url", server.URL}, want: "name=value"},
		"stdin used twice":   {stdin: "{ a }", args: []string{"-", "-F", "x=@-", "--url", server.URL}, want: "standard input"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := runQueryApp(tc.stdin, tc.args...)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want it to mention %q", err, tc.want)
			}
		})
	}
}
