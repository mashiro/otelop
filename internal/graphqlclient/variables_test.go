package graphqlclient

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestVariables(t *testing.T) {
	file := filepath.Join(t.TempDir(), "search.txt")
	if err := os.WriteFile(file, []byte("it's \"quoted\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	crFile := filepath.Join(t.TempDir(), "cr.txt")
	if err := os.WriteFile(crFile, []byte("abc\r"), 0o600); err != nil {
		t.Fatal(err)
	}
	input := NewInput(strings.NewReader("from stdin\r\n"))

	got, err := input.Variables(
		[]string{
			`search=service_name:"checkout" a=b, c,d`,
			"code=500",
			"literal=@not-a-file",
			"empty=",
		},
		[]string{
			"limit=20",
			"negative=-3",
			"padded=007",
			"signed=+5",
			"to=2026-12-02T12:15:00Z",
			"flag=true",
			"off=false",
			"nothing=null",
			"groupBy[]=service.name",
			"groupBy[]=http.route",
			"none[]",
			"file=@" + file,
			"piped=@-",
			"cr=@" + crFile,
		},
	)
	if err != nil {
		t.Fatalf("Variables: %v", err)
	}
	want := map[string]any{
		"search":   `service_name:"checkout" a=b, c,d`,
		"code":     "500",
		"literal":  "@not-a-file",
		"empty":    "",
		"limit":    int64(20),
		"negative": int64(-3),
		"padded":   "007",
		"signed":   "+5",
		"to":       "2026-12-02T12:15:00Z",
		"flag":     true,
		"off":      false,
		"nothing":  nil,
		"groupBy":  []any{"service.name", "http.route"},
		"none":     []any{},
		"file":     "it's \"quoted\"",
		"piped":    "from stdin",
		"cr":       "abc\r",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("variables = %#v\nwant %#v", got, want)
	}
}

func TestVariablesWithoutFields(t *testing.T) {
	got, err := NewInput(nil).Variables(nil, nil)
	if err != nil || got != nil {
		t.Errorf("Variables = %#v, %v; want nil, nil", got, err)
	}
}

func TestVariablesRejectsInvalidFields(t *testing.T) {
	for name, tc := range map[string]struct {
		raw, typed []string
		want       string
	}{
		"no value":         {raw: []string{"name"}, want: "name=value"},
		"no name":          {typed: []string{"=1"}, want: "name=value"},
		"empty list name":  {typed: []string{"[]=1"}, want: "name=value"},
		"set twice":        {raw: []string{"x=1"}, typed: []string{"x=2"}, want: "more than once"},
		"value then list":  {raw: []string{"x=1"}, typed: []string{"x[]=2"}, want: "as a list"},
		"missing file":     {typed: []string{"x=@" + filepath.Join(t.TempDir(), "missing")}, want: `"x"`},
		"name with $":      {raw: []string{"$search=a"}, want: "without the $"},
		"name with a dot":  {typed: []string{"service.name=a"}, want: "invalid variable name"},
		"empty file path":  {typed: []string{"x=@"}, want: "@path or @-"},
		"stdin read twice": {typed: []string{"x=@-", "y=@-"}, want: "standard input"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := NewInput(strings.NewReader("")).Variables(tc.raw, tc.typed)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %v, want it to mention %q", err, tc.want)
			}
		})
	}
}
