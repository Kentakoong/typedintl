# typedintl error contract in Go (net/http)

The shop API's error contract served from Go, with the standard library only. The handlers return the same problem documents as [`node-hono`](../node-hono), from code generated out of [`../api-contract/errors.registry.json`](../api-contract/errors.registry.json), vendored with `typedintl contract pull`. Guide: [Error contract in Go](https://github.com/Kentakoong/typedintl/wiki/Error-Contract-in-Go).

## What it shows

- `internal/apierrors/errors_gen.go` (generated): `Code` constants, `LengthUnit` enum values, one params struct per code, `New<Code>` and `Field<Code>` constructors, and the `Registry` metadata map.
- `internal/apierrors/problem.go` and its build-tagged checks (generated, static): `Problem`, `FieldError`, the wire types and `WriteProblem`.
- Handlers return errors. `handle` turns them into `application/problem+json` with `apierrors.WriteProblem`. Unknown errors become `internal.unexpected`: the cause is logged and never sent.
- `POST /api/signup` with a taken email returns 422 `validation.failed` with the field error `auth.email_taken`. An invalid email or a short password returns `validation.format` and `validation.min_length`.
- `GET /api/credits/{id}` returns 404 `credits.not_found` for an unknown id. `POST /api/credits/{id}/spend?amount=5` returns 402 `credits.insufficient` with integer params. Unknown routes return `request.not_found`.
- Request bodies are capped at 1 MiB with `http.MaxBytesReader`: a larger body returns 413 `request.body_too_large`. `main.go` sets `ReadHeaderTimeout`, `ReadTimeout`, `WriteTimeout` and `IdleTimeout`. An `X-Request-Id` is echoed back only when it matches `^[A-Za-z0-9._-]{1,128}$` (otherwise an id is generated), and an email with a display name (`Ada <ada@example.com>`) is rejected.
- `app_test.go` checks the exact wire documents and headers with `httptest`.

## Files

```text
go.mod
main.go                         # listens on $PORT (default 8080)
app.go                          # routes and handlers
app_test.go, strict_test.go     # wire output tests
internal/apierrors/             # generated: errors_gen.go, problem.go, problem_strict.go, problem_release.go
errors.registry.json            # vendored copy of ../api-contract/errors.registry.json
errors.registry.lock.json       # its source and hash, and the hash of every generated file
package.json                    # "gen" (contract pull) and "check" (contract check) scripts
```

## Run

```bash
cd examples/go-api
go run .
curl -s -X POST -d '{"email":"taken@example.com","password":"long-enough"}' localhost:8080/api/signup
curl -s localhost:8080/api/credits/nobody
go test ./...
```

## Regenerate

The generated files are committed. Regenerate them after the contract changes:

```bash
pnpm build                                     # from the repo root: builds the CLI
pnpm --filter @typedintl-examples/go-api gen   # typedintl contract pull --from ../api-contract/errors.registry.json --gen go:...
pnpm --filter @typedintl-examples/go-api check # typedintl contract check
```

`gen` vendors the registry, generates the Go package from it and records the target and every file's hash in `errors.registry.lock.json`. `check` (run by `pnpm examples:check`) fails when the vendored registry differs from `../api-contract/errors.registry.json` (the lock's local source is compared by default) or a generated Go file is stale or edited. The CI `codegen` job also regenerates the files and runs `git diff --exit-code`, `gofmt -l`, `go vet` and `go test`. A separate service repository works the same way, pulling from a URL. There `contract check` only compares with the URL when you pass `--against <url>`.

`go test -tags release ./...` builds without the 2^53 integer check (see the guide).
