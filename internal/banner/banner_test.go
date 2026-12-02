package banner

import (
	"reflect"
	"testing"

	"github.com/mashiro/otelop/internal/daemon"
)

func TestExporterRows(t *testing.T) {
	if got, want := ExporterRows(nil, "disabled"), (Rows{{Label: "Exporters", Value: "disabled"}}); !reflect.DeepEqual(got, want) {
		t.Errorf("ExporterRows(nil) = %#v, want %#v", got, want)
	}

	got := ExporterRows([]daemon.Exporter{
		{Name: "primary", URL: "https://upstream.example.com:4317", Protocol: "grpc"},
		{Name: "backup", URL: "https://backup.example.com", Protocol: "http"},
	}, "(none)")
	want := Rows{
		{Label: "Exporters", Value: "primary: GRPC https://upstream.example.com:4317"},
		{Label: "", Value: "backup: HTTP https://backup.example.com"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ExporterRows = %#v, want %#v", got, want)
	}
}
