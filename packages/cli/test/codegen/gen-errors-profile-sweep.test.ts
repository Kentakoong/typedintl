import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createProblems,
  toRegistryJson,
  validateRegistry,
  type CreateProblemsOptions,
  type ErrorRegistry,
  type ServerFieldProblem,
  type ServerProblem,
} from "@typedintl/core/errors";
import { afterAll, describe, expect, it } from "vitest";
import { generateErrors } from "../../src/codegen/generate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";

/**
 * Every combination of the wire profile options (instance prefix unset, empty and set; empty
 * members off and on; content type unset, empty and set; seven members hooks, three field
 * members hooks; a fixed and a generated request id) over eight problems: the generated Go
 * package, the generated Python module and createProblems must send the same status, headers and
 * body bytes, and call their internal-error hook the same number of times. 6,048 renders per
 * language. Needs go and python3, like gen-errors-wire.test.ts.
 */

const FIXTURE = readFileSync(
  fileURLToPath(new URL("../fixtures/gen-errors/codegen.registry.json", import.meta.url)),
  "utf8",
);
const has = (command: string, arg: string): boolean =>
  spawnSync(command, [arg], { stdio: "ignore" }).status === 0;
const toolchains = has("go", "version") && has("python3", "--version");
const required = process.env["TYPEDINTL_REQUIRE_CODEGEN"] === "1";
const GO_ENV = { ...process.env, GOTOOLCHAIN: "local", GOFLAGS: "-mod=mod" };

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const run = (command: string, args: readonly string[], cwd: string): string =>
  execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    env: GO_ENV,
    timeout: 170_000,
    maxBuffer: 256 * 1024 * 1024,
  });

/** One problem, built in each language. */
interface SweepCase {
  readonly go: string;
  readonly py: string;
  readonly ts: (problems: LooseProblems) => unknown;
}

interface LooseProblems {
  problem(code: string, params?: object, options?: object): unknown;
  field(path: string, code: string, params?: object): unknown;
  validation(input: readonly unknown[]): unknown;
}

const CASES: readonly SweepCase[] = [
  {
    go: `e.NewAuthEmailTaken(e.AuthEmailTakenParams{Email: "taken@example.com"})`,
    py: `e.auth_email_taken(email="taken@example.com")`,
    ts: (p) => p.problem("auth.email_taken", { email: "taken@example.com" }),
  },
  {
    go: `e.NewValidationFailed().WithFields(
			e.FieldAuthEmailTaken("email", e.AuthEmailTakenParams{Email: "taken@example.com"}),
			e.FieldValidationMinLength("name", e.ValidationMinLengthParams{Min: 2}),
		)`,
    py: `e.validation_failed().with_fields(
            e.field_auth_email_taken("email", email="taken@example.com"),
            e.field_validation_min_length("name", min=2))`,
    ts: (p) =>
      p.validation([
        p.field("email", "auth.email_taken", { email: "taken@example.com" }),
        p.field("name", "validation.min_length", { min: 2 }),
      ]),
  },
  {
    go: `e.NewValidationFailed()`,
    py: `e.validation_failed()`,
    ts: (p) => p.problem("validation.failed"),
  },
  {
    go: `e.NewBillingProviderDown()`,
    py: `e.billing_provider_down()`,
    ts: (p) => p.problem("billing.provider_down"),
  },
  {
    go: `e.NewBillingQuotaExceeded(e.BillingQuotaExceededParams{
			Limit: 100, Used: 99.5, RetryIn: e.DurationSeconds(90 * time.Second), OverLimit: true,
		}).WithDetail("Try again tomorrow").WithRetryAfter(30 * time.Second)`,
    py: `e.billing_quota_exceeded(limit=100, used=99.5, retry_in=timedelta(seconds=90),
            over_limit=True).with_detail("Try again tomorrow").with_retry_after(30)`,
    ts: (p) =>
      p.problem(
        "billing.quota_exceeded",
        { limit: 100, used: 99.5, retryIn: 90, overLimit: true },
        { detail: "Try again tomorrow", retryAfter: 30 },
      ),
  },
  {
    go: `e.NewInternalUnexpected()`,
    py: `e.internal_unexpected()`,
    ts: (p) => p.problem("internal.unexpected"),
  },
  {
    go: `&e.Problem{Code: e.CodeNetworkOffline}`,
    py: `e.Problem(code="network.offline")`,
    ts: (p) => p.problem("network.offline"),
  },
  {
    go: `errors.New("db password=hunter2")`,
    py: `RuntimeError("db password=hunter2")`,
    ts: () => new Error("db password=hunter2"),
  },
];

const PREFIXES = [undefined, "", "urn:acme:request:"] as const;
const EMPTY_MEMBERS = [false, true] as const;
const CONTENT_TYPES = [undefined, "", "application/problem+json; charset=utf-8"] as const;
const REQUEST_IDS = ["req_fixed", undefined] as const;

type MembersHook = NonNullable<CreateProblemsOptions<ErrorRegistry>["members"]>;
type FieldMembersHook = NonNullable<CreateProblemsOptions<ErrorRegistry>["fieldMembers"]>;

/** The members hooks, in the order of the Go and Python lists below. */
const TS_MEMBERS: readonly (MembersHook | undefined)[] = [
  undefined,
  (p: ServerProblem) => ({
    legacyCode: p.code.length,
    type: "spoof",
    ab: 1,
    zz_top: "x",
    flag: true,
    nothing: null,
  }),
  () => ({
    meta: { z: 1, a: [1, "x", null, { y: false, b: "é" }], b: { d: true, c: "c" } },
  }),
  () => {
    throw new Error("members failed");
  },
  (p: ServerProblem) => {
    if (p.code === "internal.unexpected") throw new Error("members failed");
    return { legacyCode: 7 };
  },
  () => ({ bad: Number.NaN }),
  () => undefined,
];

const GO_HOOKS = `
func membersFlat(p *e.Problem) map[string]any {
	return map[string]any{"legacyCode": len(p.Code), "type": "spoof", "ab": 1, "zz_top": "x", "flag": true, "nothing": nil}
}

func membersNested(*e.Problem) map[string]any {
	return map[string]any{"meta": map[string]any{
		"z": 1, "a": []any{1, "x", nil, map[string]any{"y": false, "b": "é"}}, "b": map[string]any{"d": true, "c": "c"},
	}}
}

func membersThrow(*e.Problem) map[string]any { panic("members failed") }

func membersThrowInternal(p *e.Problem) map[string]any {
	if p.Code == "internal.unexpected" {
		panic("members failed")
	}
	return map[string]any{"legacyCode": 7}
}

func membersNaN(*e.Problem) map[string]any { return map[string]any{"bad": math.NaN()} }

func membersNone(*e.Problem) map[string]any { return nil }

func fieldFlat(f e.FieldError) map[string]any {
	return map[string]any{"legacyCode": len(f.Code), "code": "spoof"}
}

func fieldThrow(e.FieldError) map[string]any { panic("field members failed") }

var members = []func(*e.Problem) map[string]any{
	nil, membersFlat, membersNested, membersThrow, membersThrowInternal, membersNaN, membersNone,
}

var fieldMembers = []func(e.FieldError) map[string]any{nil, fieldFlat, fieldThrow}
`;

const PY_HOOKS = `
def members_flat(p):
    return {"legacyCode": len(p.code), "type": "spoof", "ab": 1, "zz_top": "x", "flag": True, "nothing": None}


def members_nested(p):
    return {"meta": {"z": 1, "a": [1, "x", None, {"y": False, "b": "é"}], "b": {"d": True, "c": "c"}}}


def members_throw(p):
    raise RuntimeError("members failed")


def members_throw_internal(p):
    if p.code == "internal.unexpected":
        raise RuntimeError("members failed")
    return {"legacyCode": 7}


def members_nan(p):
    return {"bad": float("nan")}


def members_none(p):
    return None


def field_flat(f):
    return {"legacyCode": len(f.code), "code": "spoof"}


def field_throw(f):
    raise RuntimeError("field members failed")


MEMBERS = [None, members_flat, members_nested, members_throw, members_throw_internal, members_nan, members_none]
FIELD_MEMBERS = [None, field_flat, field_throw]
`;

const TS_FIELD_MEMBERS: readonly (FieldMembersHook | undefined)[] = [
  undefined,
  (f: ServerFieldProblem) => ({ legacyCode: f.code.length, code: "spoof" }),
  () => {
    throw new Error("field members failed");
  },
];

/** One render: its option indexes, then what was sent. */
interface Render {
  readonly key: string;
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly notified: number;
}

const GO_MAIN = `package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"strings"
	"time"

	e "sweep/apierrors"
)

var _ = errors.New
var _ = time.Second
${GO_HOOKS}
type render struct {
	Key      string            \`json:"key"\`
	Status   int               \`json:"status"\`
	Headers  map[string]string \`json:"headers"\`
	Body     string            \`json:"body"\`
	Notified int               \`json:"notified"\`
}

func main() {
	cases := []func() error{
		${CASES.map((sweepCase) => `func() error { return ${sweepCase.go} }`).join(",\n\t\t")},
	}
	prefixes := []string{"", "", "urn:acme:request:"}
	contentTypes := []string{"", "", "application/problem+json; charset=utf-8"}
	ids := []string{"req_fixed", ""}
	out := []render{}
	for c, build := range cases {
		for p, prefix := range prefixes {
			for m, empty := range []bool{false, true} {
				for t, contentType := range contentTypes {
					for h, hook := range members {
						for f, fieldHook := range fieldMembers {
							for i, id := range ids {
								notified := 0
								opts := e.WriteOptions{
									OnInternal: func(error, string) { notified++ }, InstancePrefix: prefix,
									EmptyMembers: empty, ContentType: contentType, Members: hook, FieldMembers: fieldHook,
								}
								status, header, body := e.RenderProblem(build(), id, opts)
								headers := map[string]string{}
								for key := range header {
									headers[strings.ToLower(key)] = header.Get(key)
								}
								key := fmt.Sprintf("%d-%d-%d-%d-%d-%d-%d", c, p, m, t, h, f, i)
								out = append(out, render{key, status, headers, string(body), notified})
							}
						}
					}
				}
			}
		}
	}
	_ = json.NewEncoder(os.Stdout).Encode(out)
}
`;

const PY_MAIN = `import json
from datetime import timedelta

import apierrors as e
${PY_HOOKS}

CASES = [
    ${CASES.map((sweepCase) => `lambda: ${sweepCase.py}`).join(",\n    ")},
]
PREFIXES = [None, "", "urn:acme:request:"]
CONTENT_TYPES = [None, "", "application/problem+json; charset=utf-8"]
IDS = ["req_fixed", None]
out = []
for c, build in enumerate(CASES):
    for p, prefix in enumerate(PREFIXES):
        for m, empty in enumerate([False, True]):
            for t, content_type in enumerate(CONTENT_TYPES):
                for h, hook in enumerate(MEMBERS):
                    for f, field_hook in enumerate(FIELD_MEMBERS):
                        for i, rid in enumerate(IDS):
                            calls = []
                            status, headers, body = e.problem_response(
                                build(), request_id=rid, on_internal=lambda cause, r: calls.append(r),
                                instance_prefix=prefix, empty_members=empty, content_type=content_type,
                                members=hook, field_members=field_hook)
                            out.append({
                                "key": f"{c}-{p}-{m}-{t}-{h}-{f}-{i}", "status": status,
                                "headers": {k.lower(): v for k, v in headers.items()},
                                "body": json.dumps(body, separators=(",", ":"), ensure_ascii=False),
                                "notified": len(calls)})
print(json.dumps(out))
`;

function isErrorRegistry(value: unknown): value is ErrorRegistry {
  return validateRegistry(value).length === 0;
}

function tsRenders(): Render[] {
  const registry = toRegistryJson(JSON.parse(FIXTURE));
  if (!isErrorRegistry(registry)) throw new TypeError("invalid fixture");
  const out: Render[] = [];
  const combos = CASES.flatMap((sweepCase, c) =>
    PREFIXES.flatMap((prefix, p) =>
      EMPTY_MEMBERS.flatMap((empty, m) =>
        CONTENT_TYPES.flatMap((contentType, t) =>
          TS_MEMBERS.flatMap((hook, h) =>
            TS_FIELD_MEMBERS.flatMap((fieldHook, f) =>
              REQUEST_IDS.map((id, i) => ({
                key: `${c}-${p}-${m}-${t}-${h}-${f}-${i}`,
                sweepCase,
                options: {
                  instancePrefix: prefix,
                  emptyMembers: empty,
                  contentType,
                  members: hook,
                  fieldMembers: fieldHook,
                  ...(id === undefined ? {} : { requestId: () => id }),
                },
              })),
            ),
          ),
        ),
      ),
    ),
  );
  for (const { key, sweepCase, options } of combos) {
    let notified = 0;
    const problems = createProblems(registry, {
      ...options,
      onInternal: () => {
        notified += 1;
      },
    });
    const loose: LooseProblems = problems;
    const error = sweepCase.ts(loose);
    notified = 0;
    const { status, headers, body } = problems.toBody(error);
    out.push({
      key,
      status,
      headers: Object.fromEntries(headers.entries()),
      body: JSON.stringify(body),
      notified,
    });
  }
  return out;
}

/** Renders by key, with generated request ids (req_ and 12 hex digits) made comparable. */
function byKey(output: string): Map<string, Render> {
  const parsed: unknown = JSON.parse(output.replaceAll(/req_[0-9a-f]{12}/gu, "req_generated"));
  if (!Array.isArray(parsed)) throw new TypeError("not an array");
  const renders = parsed.filter(
    (item): item is Render => typeof item === "object" && item !== null,
  );
  // Header order is not part of the wire: compare them sorted.
  const sorted = (render: Render): Render => ({
    ...render,
    headers: Object.fromEntries(
      Object.entries(render.headers).toSorted(([a], [b]) => a.localeCompare(b)),
    ),
  });
  return new Map(renders.map((render) => [render.key, sorted(render)]));
}

const differs = (left: Render | undefined, right: Render | undefined): boolean =>
  JSON.stringify(left) !== JSON.stringify(right);

describe.skipIf(!toolchains && !required)("profile option sweep (go + python3)", () => {
  it("renders 6,048 combinations the same in Go, Python and TypeScript", async () => {
    const dir = mkdtempSync(join(tmpdir(), "typedintl-sweep-"));
    tempDirs.push(dir);
    const sources = createMemorySourceProvider({ "r.json": FIXTURE });
    const go = await generateErrors(sources, {
      lang: "go",
      registry: "r.json",
      out: "apierrors/errors_gen.go",
    });
    const py = await generateErrors(sources, { lang: "py", registry: "r.json" });
    mkdirSync(join(dir, "apierrors"));
    writeFileSync(join(dir, "apierrors/errors_gen.go"), go.content);
    for (const file of go.files) writeFileSync(join(dir, file.name), file.content);
    writeFileSync(join(dir, "go.mod"), "module sweep\n\ngo 1.24\n");
    writeFileSync(join(dir, "main.go"), GO_MAIN);
    writeFileSync(join(dir, "apierrors.py"), py.content);
    writeFileSync(join(dir, "main.py"), PY_MAIN);
    const goOut = byKey(run("go", ["run", "."], dir));
    const pyOut = byKey(run("python3", ["main.py"], dir));
    const tsOut = byKey(JSON.stringify(tsRenders()));
    expect([tsOut.size, goOut.size, pyOut.size]).toEqual([6048, 6048, 6048]);
    const diffs = [...tsOut.keys()].filter(
      (key) => differs(tsOut.get(key), goOut.get(key)) || differs(tsOut.get(key), pyOut.get(key)),
    );
    const [first] = diffs;
    expect(
      first === undefined
        ? []
        : [diffs.length, first, tsOut.get(first), goOut.get(first), pyOut.get(first)].map((item) =>
            JSON.stringify(item),
          ),
    ).toEqual([]);
    // The sweep covers what it claims: every outcome kind shows up.
    const renders = [...tsOut.values()];
    expect(new Set(renders.map((render) => render.status))).toEqual(
      new Set([409, 422, 429, 503, 500]),
    );
    expect(renders.some((render) => render.body.includes('"meta":{"a":[1,"x",null'))).toBe(true);
    expect(renders.some((render) => render.notified === 1)).toBe(true);
    expect(renders.every((render) => render.notified <= 1)).toBe(true);
  }, 300_000);
});
