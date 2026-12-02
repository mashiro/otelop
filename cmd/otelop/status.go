package main

import (
	"context"

	"github.com/urfave/cli/v3"

	"github.com/mashiro/otelop/internal/daemon"
	"github.com/mashiro/otelop/internal/status"
)

func statusCommand() *cli.Command {
	return &cli.Command{
		Name:   "status",
		Usage:  "Show whether otelop is running and what it is listening on",
		Action: runStatus,
	}
}

func runStatus(ctx context.Context, cmd *cli.Command) error {
	meta, running, err := daemon.Running()
	if err != nil {
		return err
	}
	status.Write(ctx, cmd.Writer, meta, running)
	return nil
}
