package main

import (
	"context"
	"log/slog"
	"os"

	"github.com/urfave/cli/v3"
)

var version = "dev"

func main() {
	if err := newApp(version).Run(context.Background(), os.Args); err != nil {
		slog.Error("fatal", "error", err)
		os.Exit(1)
	}
}

func newApp(version string) *cli.Command {
	return &cli.Command{
		Name:    "otelop",
		Usage:   "Browser-based OpenTelemetry viewer",
		Version: version,
		Commands: []*cli.Command{
			startCommand(version),
			restartCommand(version),
			stopCommand(),
			startupCommand(),
			statusCommand(),
			infoCommand(version),
			logsCommand(),
			versionCommand(version),
			docsCommand(),
			queryCommand(),
		},
	}
}
