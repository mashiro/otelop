package status

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mashiro/otelop/internal/daemon"
)

func TestWrite(t *testing.T) {
	respond := func(contentType, body string) string {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", contentType)
			_, _ = io.WriteString(w, body)
		}))
		t.Cleanup(server.Close)
		return strings.TrimPrefix(server.URL, "http://")
	}
	live := respond("application/json", `{"data":{"status":{"version":"v9.9.9","httpAddr":":4319","debug":true}}}`)
	broken := respond("application/json", `{"errors":[{"message":"boom"}],"data":null}`)

	for name, tc := range map[string]struct {
		meta    *daemon.Metadata
		running bool
		want    []string
		absent  []string
	}{
		"not running": {want: []string{"otelop is not running\n"}},
		"stale metadata": {
			meta: &daemon.Metadata{PID: 42},
			want: []string{"stale metadata for pid 42", "otelop stop"},
		},
		"live status": {
			meta:    &daemon.Metadata{PID: 42, Version: "recorded", HTTPAddr: live},
			running: true,
			want:    []string{"is running (debug)", "v9.9.9", "42"},
			absent:  []string{"recorded", "status query failed"},
		},
		"status query fails": {
			meta:    &daemon.Metadata{PID: 42, Version: "recorded", HTTPAddr: broken},
			running: true,
			want:    []string{"status query failed: graphql: boom", "recorded", "42"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var out bytes.Buffer
			Write(context.Background(), &out, tc.meta, tc.running)
			for _, want := range tc.want {
				if !strings.Contains(out.String(), want) {
					t.Errorf("output missing %q:\n%s", want, out.String())
				}
			}
			for _, absent := range tc.absent {
				if strings.Contains(out.String(), absent) {
					t.Errorf("output contains %q:\n%s", absent, out.String())
				}
			}
		})
	}
}
