package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/urfave/cli/v3"

	"github.com/mashiro/otelop/internal/daemon"
	"github.com/mashiro/otelop/internal/graphqlclient"
)

const queryTimeout = 5 * time.Minute

func queryCommand() *cli.Command {
	return &cli.Command{
		Name:      "query",
		Usage:     "Send a GraphQL query to otelop and print the JSON response",
		ArgsUsage: "<query>",
		Description: `The query is the argument, a document with one operation; pass - to read it
from standard input.
Each -f and -F sets one GraphQL variable:

  otelop query 'query ($search: String, $limit: Int) {
      traces(search: $search, limit: $limit) { items { traceId } }
    }' -f search='service_name:"checkout"' -F limit=20

-F turns true, false, null, and integers into JSON values, and reads the value
from a file with name=@path or from standard input with name=@-, dropping one
trailing newline. Repeat name[]=value to build a list, using only -f or only -F
for one list; name[] alone is an empty list.

The command exits with an error when the response contains GraphQL errors.`,
		// A value such as `search=a,b` must stay one variable.
		DisableSliceFlagSeparator: true,
		Flags: []cli.Flag{
			&cli.StringSliceFlag{
				Name:    "raw-field",
				Aliases: []string{"f"},
				Usage:   "set a string variable as `name=value`",
			},
			&cli.StringSliceFlag{
				Name:    "field",
				Aliases: []string{"F"},
				Usage:   "set a typed variable as `name=value`",
			},
			&cli.StringFlag{
				Name:  "url",
				Usage: "base `URL` of the otelop instance (default: the background instance on this machine)",
			},
		},
		Action: runQuery,
	}
}

func runQuery(ctx context.Context, cmd *cli.Command) error {
	switch cmd.NArg() {
	case 0:
		return errors.New("query is required; pass it as the argument, or pass - to read it from standard input")
	case 1:
	default:
		return errors.New("query accepts one query; pass variables with -f or -F")
	}
	input := graphqlclient.NewInput(cmd.Root().Reader)

	variables, err := input.Variables(cmd.StringSlice("raw-field"), cmd.StringSlice("field"))
	if err != nil {
		return err
	}
	query := cmd.Args().First()
	if query == "-" {
		if query, err = input.ReadAll(); err != nil {
			return err
		}
	}
	if strings.TrimSpace(query) == "" {
		return errors.New("query is empty")
	}

	endpoint, err := graphqlclient.ResolveEndpoint(cmd.String("url"), daemon.Running)
	if err != nil {
		return err
	}
	reqCtx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	response, err := graphqlclient.Post(reqCtx, endpoint, query, variables)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintln(cmd.Root().Writer, strings.TrimRight(string(response), "\n")); err != nil {
		return err
	}
	return graphqlclient.ResponseError(response)
}
