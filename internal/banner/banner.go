// Package banner renders the labelled rows the CLI prints for start, status,
// and info.
package banner

import (
	"fmt"
	"io"
	"strings"

	"github.com/mashiro/otelop/internal/daemon"
	"github.com/mashiro/otelop/internal/netutil"
	otelruntime "github.com/mashiro/otelop/internal/runtime"
)

const (
	colorCyanBold = "\033[1;36m"
	colorReset    = "\033[0m"
)

type Row struct{ Label, Value string }
type Rows []Row

// Write prints the otelop heading followed by suffix, then one line per row.
func Write(w io.Writer, suffix string, rows Rows) {
	_, _ = fmt.Fprintf(w, "  %sotelop%s%s\n\n", colorCyanBold, colorReset, suffix)
	for _, r := range rows {
		_, _ = fmt.Fprintf(w, "  %-14s %s\n", r.Label, r.Value)
	}
	_, _ = fmt.Fprintln(w)
}

// WebUIDisplay is netutil.Loopback with an "on error, fall back to the raw
// address" safety net for cosmetic output where a parse error shouldn't
// replace the address with an empty string.
func WebUIDisplay(addr string) string {
	display, err := netutil.Loopback(addr)
	if err != nil {
		return addr
	}
	return display
}

// ExporterRows renders one banner row per upstream exporter, labeling only
// the first. The fallback text differs by caller: `start`/`status` use
// "disabled" (an operational state), `info` uses "(none)" (a config value
// that's simply unset).
func ExporterRows(exporters []daemon.Exporter, fallback string) Rows {
	return ExporterRowsWith(len(exporters), fallback, func(i int) string {
		return FormatExporter(exporters[i])
	})
}

// ExporterRowsWith is ExporterRows with the text of each row supplied by format.
func ExporterRowsWith(n int, fallback string, format func(int) string) Rows {
	if n == 0 {
		return Rows{{Label: "Exporters", Value: fallback}}
	}
	rows := make(Rows, n)
	for i := range n {
		label := ""
		if i == 0 {
			label = "Exporters"
		}
		rows[i] = Row{Label: label, Value: format(i)}
	}
	return rows
}

func FormatExporter(e daemon.Exporter) string {
	return fmt.Sprintf("%s: %s %s", e.Name, strings.ToUpper(e.Protocol), e.URL)
}

// ExporterSummaries is what start/status display and persist: credentials
// are redacted and auth settings are left out.
func ExporterSummaries(exporters []otelruntime.ExporterOptions) []daemon.Exporter {
	out := make([]daemon.Exporter, len(exporters))
	for i, e := range exporters {
		out[i] = daemon.Exporter{Name: e.Name, URL: otelruntime.RedactURL(e.URL), Protocol: e.Protocol}
	}
	return out
}
