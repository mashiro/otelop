# otelop Development Guidelines

## Project Overview

A tool for persistently storing and visualizing OpenTelemetry signals (Traces / Metrics / Logs) in the browser in real time.

## Development Commands

```bash
mise run dev      # Start the dev server
mise run check    # Format, lint, type-check
mise run test     # Run Go + frontend tests
mise run build    # Build
```

## Backend

- Go + OpenTelemetry Collector (embedded)
- lint: `golangci-lint run ./...`
- Auto-format: `golangci-lint fmt ./...`
- Tests: `go test ./...`
- Tests live alongside their packages; DuckDB storage coverage is in `internal/storage/`
- Keep `cmd/otelop/` to flag definitions and wiring. Put the logic a command runs in a package under `internal/`

## Documentation

- `internal/docs/` holds only the Markdown bundled into the binary and served by `otelop docs` (every file needs `description` frontmatter). Anything placed there ships to users
- When a change alters the GraphQL API (`internal/graphql/schema.graphql`, resolver behaviour, the `search` grammar or the fields it covers, limits), update `internal/docs/investigate-telemetry.md` in the same change. Document the whole API surface there: nothing in it is private, including queries the UI is the main consumer of. Keep it one page: an investigation rarely stays within one signal. It is read by AI agents that query the API directly, so leave the browser UI out of it, and leave field-by-field reference to the schema descriptions, which agents read through introspection
- `skills/otelop-inspect/SKILL.md` is the entry point an agent loads when it needs to inspect telemetry in otelop. Keep its `description` narrow: it must not trigger on a vague remark such as "this is slow" and start investigating unasked. Keep the body to the steps and safety rules; API detail belongs in the bundled docs
- `docs/` is for repository-facing material (design notes, README images). It is not embedded

## Frontend

- Uses vite-plus (vp). Run commands via package.json scripts
- Auto-format: `pnpm --filter otelop-frontend fix`
- Tests: `pnpm --filter otelop-frontend test`. They run in headless Chromium through Vitest Browser Mode; `mise run test` downloads the browser on first use (`mise run install:browser`)
- Write tests with `vitest-browser-react/pure`, locators from `vite-plus/test/browser`, and `expect.element` / `expect.poll`
- Test helpers are consolidated in `frontend/src/test/factories.ts`

## Coding Conventions

### CSS / Styling

- Use shadcn semantic colors (`bg-muted`, `text-foreground`, etc.). Avoid arbitrary opacity like `bg-foreground/[0.03]`
- Verify both light and dark mode. Light mode is easy to overlook
- `glass-card` is the card background. In light mode it shifts toward white (the main content is brighter than its surroundings)
- shadcn component default styles can override custom styles via the `dark:` prefix. Add `dark:` overrides as needed

### React / State Management

- Don't call `setState` inside `useEffect`. Handle it directly in event handlers
- For `useRef` timers, `clearTimeout` in the `useEffect` cleanup on unmount
- Extract duplicated patterns into factory functions or components (e.g. `createSearchAtom`, `CopyJsonButton`)
- Before creating a new UI component, check whether shadcn already provides one

### Timestamps

- Use `Temporal.Instant.from(...)` (from `temporal-polyfill`) for parsing/comparing OTel timestamps. `Date.parse` truncates to milliseconds and loses the nanosecond precision that OTel emits

### Comments

- WHAT comments (`{/* Bar */}`, `{/* Operation name */}`) are unnecessary — the code is self-evident
- Keep only WHY comments (why this implementation)

## Workflow

- Don't commit until the user gives permission
- Always run `mise run check` and `mise run test` after making changes
- Use agent-browser to verify both light and dark mode only when a change affects UI appearance or user interactions. Backend-only changes (such as storage SQL fixes) do not require browser verification unless they also change UI behavior.
- When changing the UI design, capture screenshots of the updated UI in both light and dark mode and attach them to the pull request.
- Store screenshots intended for pull requests outside the repository (for example, in `/tmp`). Do not save or commit them under `docs/` or any other repository directory.
- Use `gh` rather than browser automation to create or update pull requests and attach screenshots. Both `gh pr edit` and `gh pr comment` support `--attach`. Specify the actual paths of the screenshots generated for the current change, repeating `--attach` for multiple images. Check the command's `--help` before assuming image uploads are unsupported. Removing such images from the repository must not remove the screenshots from the PR.

### Verification environment

- Use `mise run e2e-env` for any e2e/manual verification. It boots an isolated backend + frontend on high ports (14317/14318/14319 backend, 15173 frontend) against a throwaway temp DuckDB file, then tears everything down on exit
- The live dev servers (`:4319` backend, `:5173` frontend) and the user's real DuckDB file are managed by the user's own orchestrator — treat them as **read-only** for verification purposes
- Never edit `frontend/vite.config.ts` to retarget the dev proxy at a different backend — the proxy target is already an env var (`OTELOP_BACKEND_ORIGIN`); `mise run e2e-env` sets it for you
- Never kill a process you didn't start (e.g. `kill 0`, `pkill vite`, `pkill otelop`) — this includes the live dev servers

### Commit messages and pull requests

Write commit messages and pull request titles and descriptions in English.

Releases are cut by [release-please](https://github.com/googleapis/release-please), so commit messages and PR titles must follow [Conventional Commits](https://www.conventionalcommits.org/). release-please parses these to derive the next version and generate the changelog.

- Format: `type(scope): subject` (e.g. `fix(collector): normalize confmap values for static provider`)
- Common types: `feat` (minor bump), `fix` (patch bump), `chore`, `docs`, `refactor`, `test`, `ci`, `build`, `perf`
- Use `!` or a `BREAKING CHANGE:` footer for breaking changes (major bump)
- Scope is optional but encouraged — match existing scopes in `git log` (e.g. `collector`, `cli`, `proxy`, `frontend`, `store`, `deps`)
- Squash-merge PRs inherit the PR title as the commit, so the PR title must follow the same rules
