# Development

The main development tasks are managed by mise:

```bash
mise run install       # install Go and frontend dependencies
mise run dev           # start backend and frontend development servers
mise run check         # format, lint, and type-check
mise run test          # run Go and frontend tests
mise run test:coverage # run Go and frontend tests with coverage reports
mise run build         # build the embedded frontend and Go binary
```

Component tasks can also be run directly, such as `mise run dev:backend`,
`mise run test:frontend`, or `mise run build:frontend`.

The frontend tests run in headless Chromium through Vitest Browser Mode.
The test tasks download the browser on first use.

`mise run test:coverage` writes `coverage/backend.out` and
`frontend/coverage/lcov.info`, with HTML reports at `coverage/backend.html` and
`frontend/coverage/index.html`. CI publishes the combined coverage with
[octocov](https://github.com/k1LoW/octocov) in the job summary and, for pull
requests from this repository, as a comment compared against `main`.

The backend automatically restarts when Go sources, GraphQL schemas, bundled documentation, `go.mod`,
or `go.sum` change, using [Air](https://github.com/air-verse/air) managed by mise.
Test-only Go files are excluded. Changes are debounced for
300 ms; frontend assets are built once at startup, not on each backend restart.
Vite handles frontend updates separately. If Go compilation fails, fix the
source and save again to retry. The isolated `e2e-env` uses the same watcher
and retains its temporary database across restarts.
