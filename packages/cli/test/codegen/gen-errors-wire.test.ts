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
} from "@typedintl/core/errors";
import { afterAll, describe, expect, it } from "vitest";
import { generateErrors } from "../../src/codegen/generate.js";
import { createMemorySourceProvider } from "../../src/project/source-provider.js";
import { HOSTILE, hostileRegistry } from "./gen-errors-hostile.js";

/**
 * Cross-language wire equivalence: the generated Go package, the generated Python module and
 * `createProblems(...).toBody` must render identical problem documents (and headers) for the same
 * problems, across every param type, and call their internal-error hook (onInternal / OnInternal /
 * on_internal) for the same responses: once per 5xx. Needs `go` and `python3` on PATH; skipped (with a notice)
 * without them, and failing instead when TYPEDINTL_REQUIRE_CODEGEN=1 (the CI codegen job).
 */

const FIXTURES = fileURLToPath(new URL("../fixtures/gen-errors/", import.meta.url));
const FIXTURE = readFileSync(join(FIXTURES, "codegen.registry.json"), "utf8");
const REQUEST_ID = "req_fixed";

const has = (command: string, arg: string): boolean =>
  spawnSync(command, [arg], { stdio: "ignore" }).status === 0;
const toolchains = has("go", "version") && has("python3", "--version");
const required = process.env["TYPEDINTL_REQUIRE_CODEGEN"] === "1";
if (!toolchains && !required) {
  console.warn("[gen-errors-wire] skipped: go and python3 must both be on PATH");
}

const GO_ENV = { ...process.env, GOTOOLCHAIN: "local", GOFLAGS: "-mod=mod" };
const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "typedintl-wire-"));
  tempDirs.push(dir);
  return dir;
}

const run = (command: string, args: readonly string[], cwd: string): string =>
  execFileSync(command, args, { cwd, encoding: "utf8", env: GO_ENV, timeout: 170_000 });

/** A Go module with the generated package in `apierrors/` and `main.go` at the root. */
async function goModule(registry: string, main: string): Promise<string> {
  const dir = tempDir();
  const sources = createMemorySourceProvider({ "r.json": registry });
  const out = "apierrors/errors_gen.go";
  const result = await generateErrors(sources, { lang: "go", registry: "r.json", out });
  expect(result.issues).toEqual([]);
  mkdirSync(join(dir, "apierrors"));
  writeFileSync(join(dir, out), result.content);
  for (const file of result.files) writeFileSync(join(dir, file.name), file.content);
  writeFileSync(join(dir, "go.mod"), "module wiretest\n\ngo 1.24\n");
  writeFileSync(join(dir, "main.go"), main);
  return dir;
}

/** Names a Go file declares at the top level (methods by their receiver type). */
const declared = (content: string): string[] =>
  [...content.matchAll(/^(?:func|type|var) (?:\(\w+ \*?)?(\w+)/gmu)].map((match) => match[1] ?? "");

/** A directory with the generated module as `apierrors.py` and `main.py`. */
async function pyModule(registry: string, main: string): Promise<string> {
  const dir = tempDir();
  const sources = createMemorySourceProvider({ "r.json": registry });
  const result = await generateErrors(sources, { lang: "py", registry: "r.json" });
  expect(result.issues).toEqual([]);
  writeFileSync(join(dir, "apierrors.py"), result.content);
  writeFileSync(join(dir, "main.py"), main);
  return dir;
}

/** `createProblems` over a registry parsed from JSON (codes are not literal types here). */
interface LooseProblems {
  problem(code: string, params?: object, options?: object): unknown;
  field(path: string, code: string, params?: object): unknown;
  validation(input: readonly unknown[]): unknown;
}

/** One problem, built in each language. */
interface WireCase {
  readonly name: string;
  readonly go: string;
  readonly py: string;
  readonly ts: (problems: LooseProblems) => unknown;
}

const CASES: readonly WireCase[] = [
  {
    name: "string param, field surface",
    go: `e.NewAuthEmailTaken(e.AuthEmailTakenParams{Email: "taken@example.com"})`,
    py: `e.auth_email_taken(email="taken@example.com")`,
    ts: (p) => p.problem("auth.email_taken", { email: "taken@example.com" }),
  },
  {
    name: "money, currency, enum, datetime with milliseconds in +07:00, date",
    go: `e.NewBillingPriceChanged(e.BillingPriceChangedParams{
			Total: e.Money{AmountMinor: 129900, Currency: "THB"}, Currency: "USD", Tier: e.PlanTierPro,
			ChangedAt: ptr(e.DateTime(time.Date(2026, 9, 30, 23, 59, 59, 123_456_789, ict))),
			RenewsOn: &e.Date{Year: 2026, Month: time.October, Day: 1},
		})`,
    py: `e.billing_price_changed(total=e.Money(129900, "THB"), currency="USD", tier="pro",
            changed_at=datetime(2026, 9, 30, 23, 59, 59, 123456, tzinfo=ICT), renews_on=date(2026, 10, 1))`,
    ts: (p) =>
      p.problem("billing.price_changed", {
        total: { amountMinor: 129_900, currency: "THB" },
        currency: "USD",
        tier: "pro",
        changedAt: new Date("2026-09-30T23:59:59.123+07:00"),
        renewsOn: "2026-10-01",
      }),
  },
  {
    name: "optional params omitted, whole-second datetime",
    go: `e.NewBillingPriceChanged(e.BillingPriceChangedParams{
			Total: e.Money{AmountMinor: 0, Currency: "EUR"}, Currency: "EUR", Tier: e.PlanTierFree,
			ChangedAt: ptr(e.DateTime(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC))),
		})`,
    py: `e.billing_price_changed(total=e.Money(0, "EUR"), currency="EUR", tier="free",
            changed_at=datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC))`,
    ts: (p) =>
      p.problem("billing.price_changed", {
        total: { amountMinor: 0, currency: "EUR" },
        currency: "EUR",
        tier: "free",
        changedAt: new Date("2026-01-02T03:04:05Z"),
      }),
  },
  {
    name: "integer, number, duration, boolean, safe detail, retryAfter",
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
    name: "zero and false values are kept",
    go: `e.NewBillingQuotaExceeded(e.BillingQuotaExceededParams{})`,
    py: `e.billing_quota_exceeded(limit=0, used=0.0, retry_in=0, over_limit=False)`,
    ts: (p) =>
      p.problem("billing.quota_exceeded", { limit: 0, used: 0, retryIn: 0, overLimit: false }),
  },
  {
    name: "empty detail is omitted",
    go: `e.NewBillingQuotaExceeded(e.BillingQuotaExceededParams{Limit: 1}).WithDetail("")`,
    py: `e.billing_quota_exceeded(limit=1, used=0.0, retry_in=0, over_limit=False).with_detail("")`,
    ts: (p) =>
      p.problem(
        "billing.quota_exceeded",
        { limit: 1, used: 0, retryIn: 0, overLimit: false },
        { detail: "" },
      ),
  },
  {
    name: "registered 5xx: on_internal called, detail withheld, empty title falls back to the code",
    go: `e.NewBillingProviderDown().WithDetail("upstream said no")`,
    py: `e.billing_provider_down().with_detail("upstream said no")`,
    ts: (p) => p.problem("billing.provider_down", undefined, { detail: "upstream said no" }),
  },
  {
    name: "keyword and initialism param names",
    go: `e.NewOrdersMoved(e.OrdersMovedParams{From: "a/b <&>", UserID: "u_1"})`,
    py: `e.orders_moved(from_="a/b <&>", user_id="u_1")`,
    ts: (p) => p.problem("orders.moved", { from: "a/b <&>", userId: "u_1" }),
  },
  {
    name: "list of objects (optional enum, money, datetime fields), list of enums, list of strings",
    go: `e.NewOrdersUnavailable(e.OrdersUnavailableParams{
			Items: []e.OrdersUnavailableItemsItem{
				{SKU: "A-1", Quantity: 2},
				{SKU: "B-2", Quantity: 1, Kind: ptr(e.PlanTierEnterprise), Price: &e.Money{AmountMinor: 500, Currency: "JPY"},
					Until: ptr(e.DateTime(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)))},
			},
			Tiers: []e.PlanTier{e.PlanTierFree, e.PlanTierPro},
			Tags:  []string{"x", "ünicode"},
		})`,
    py: `e.orders_unavailable(items=[e.OrdersUnavailableItemsItem(sku="A-1", quantity=2),
            e.OrdersUnavailableItemsItem(sku="B-2", quantity=1, kind="enterprise", price=e.Money(500, "JPY"),
                until=datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC))],
            tiers=["free", "pro"], tags=("x", "\\u00fcnicode"))`,
    ts: (p) =>
      p.problem("orders.unavailable", {
        items: [
          { sku: "A-1", quantity: 2 },
          {
            sku: "B-2",
            quantity: 1,
            kind: "enterprise",
            price: { amountMinor: 500, currency: "JPY" },
            until: new Date("2026-01-02T03:04:05Z"),
          },
        ],
        tiers: ["free", "pro"],
        tags: ["x", "ünicode"],
      }),
  },
  {
    name: "optional list set to empty is sent as [], required empty lists too",
    go: `e.NewOrdersUnavailable(e.OrdersUnavailableParams{
			Items: []e.OrdersUnavailableItemsItem{}, Tiers: []e.PlanTier{}, Tags: []string{},
		})`,
    py: `e.orders_unavailable(items=[], tiers=[], tags=[])`,
    ts: (p) => p.problem("orders.unavailable", { items: [], tiers: [], tags: [] }),
  },
  {
    name: "optional list left unset is omitted",
    go: `e.NewOrdersUnavailable(e.OrdersUnavailableParams{
			Items: []e.OrdersUnavailableItemsItem{}, Tiers: []e.PlanTier{e.PlanTierPro},
		})`,
    py: `e.orders_unavailable(items=[], tiers=["pro"])`,
    ts: (p) => p.problem("orders.unavailable", { items: [], tiers: ["pro"] }),
  },
  {
    name: "bytes up to 2^53-1",
    go: `e.NewUploadTooLarge(e.UploadTooLargeParams{Size: 1048576, Max: ptr(e.Bytes(9007199254740991))})`,
    py: `e.upload_too_large(size=1048576, max=9007199254740991)`,
    ts: (p) => p.problem("upload.too_large", { size: 1_048_576, max: 9_007_199_254_740_991 }),
  },
  {
    name: "an integer beyond 2^53-1 becomes internal.unexpected",
    go: `e.NewUploadTooLarge(e.UploadTooLargeParams{Size: 9007199254740992})`,
    py: `e.upload_too_large(size=9007199254740992)`,
    ts: (p) => p.problem("upload.too_large", { size: 2 ** 53 }),
  },
  {
    name: "a number param with an integral value beyond 2^53-1 is a float (no integer check)",
    go: `e.NewBillingQuotaExceeded(e.BillingQuotaExceededParams{Limit: 1, Used: 9007199254740994})`,
    py: `e.billing_quota_exceeded(limit=1, used=9007199254740994, retry_in=0, over_limit=False)`,
    ts: (p) =>
      p.problem("billing.quota_exceeded", {
        limit: 1,
        used: 9_007_199_254_740_994,
        retryIn: 0,
        overLimit: false,
      }),
  },
  {
    name: "a number param of 1e20 (a Python int) is sent as a number",
    go: `e.NewBillingQuotaExceeded(e.BillingQuotaExceededParams{Limit: 1, Used: 1e20})`,
    py: `e.billing_quota_exceeded(limit=1, used=10**20, retry_in=0, over_limit=False)`,
    ts: (p) =>
      p.problem("billing.quota_exceeded", { limit: 1, used: 1e20, retryIn: 0, overLimit: false }),
  },
  {
    name: "validation.failed with field errors",
    go: `e.NewValidationFailed().WithFields(
			e.FieldAuthEmailTaken("email", e.AuthEmailTakenParams{Email: "taken@example.com"}),
			e.FieldValidationMinLength("password", e.ValidationMinLengthParams{Min: 8, Unit: ptr(e.LengthUnitCharacters)}),
			e.FieldValidationMinLength("items.0.name", e.ValidationMinLengthParams{Min: 2}),
		)`,
    py: `e.validation_failed().with_fields(
            e.field_auth_email_taken("email", email="taken@example.com"),
            e.field_validation_min_length("password", min=8, unit="characters"),
            e.field_validation_min_length("items.0.name", min=2))`,
    ts: (p) =>
      p.validation([
        p.field("email", "auth.email_taken", { email: "taken@example.com" }),
        p.field("password", "validation.min_length", { min: 8, unit: "characters" }),
        p.field("items.0.name", "validation.min_length", { min: 2 }),
      ]),
  },
  {
    name: "code without params",
    go: `e.NewValidationFailed()`,
    py: `e.validation_failed()`,
    ts: (p) => p.problem("validation.failed"),
  },
  {
    name: "explicit internal.unexpected",
    go: `e.NewInternalUnexpected()`,
    py: `e.internal_unexpected()`,
    ts: (p) => p.problem("internal.unexpected"),
  },
  {
    name: "a client-origin code thrown on the server becomes internal.unexpected",
    go: `&e.Problem{Code: e.CodeNetworkOffline}`,
    py: `e.Problem(code="network.offline")`,
    ts: (p) => p.problem("network.offline"),
  },
  {
    name: "unknown errors become internal.unexpected without leaking",
    go: `errors.New("db password=hunter2")`,
    py: `RuntimeError("db password=hunter2")`,
    ts: () => new Error("db password=hunter2"),
  },
];

/** Extra declarations and WriteOptions fields of a Go main (a wire profile). */
interface GoProfile {
  readonly decls: string;
  readonly options: string;
}

const NO_GO_PROFILE: GoProfile = { decls: "", options: "" };

const goMain = (profile = NO_GO_PROFILE): string => `package main

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"time"

	e "wiretest/apierrors"
)

var _ = errors.New

func ptr[T any](v T) *T { return &v }
${profile.decls}
type result struct {
	Status   int               \`json:"status"\`
	Headers  map[string]string \`json:"headers"\`
	Body     json.RawMessage   \`json:"body"\`
	Notified int               \`json:"notified"\`
}

func main() {
	ict := time.FixedZone("ICT", 7*3600)
	_ = ict
	cases := []error{
		${CASES.map((wireCase) => wireCase.go).join(",\n\t\t")},
	}
	out := []result{}
	for _, err := range cases {
		notified := 0
		opts := e.WriteOptions{OnInternal: func(error, string) { notified++ }${profile.options}}
		status, header, body := e.RenderProblem(err, "${REQUEST_ID}", opts)
		headers := map[string]string{}
		for key := range header {
			headers[strings.ToLower(key)] = header.Get(key)
		}
		out = append(out, result{Status: status, Headers: headers, Body: body, Notified: notified})
	}
	_ = json.NewEncoder(os.Stdout).Encode(out)
}
`;

/** Extra definitions and problem_response keyword arguments of a Python main (a wire profile). */
interface PyProfile {
  readonly defs: string;
  readonly kwargs: string;
}

const NO_PY_PROFILE: PyProfile = { defs: "", kwargs: "" };

const pyMain = (profile = NO_PY_PROFILE): string => `import json
from datetime import UTC, date, datetime, timedelta, timezone

import apierrors as e

ICT = timezone(timedelta(hours=7))
${profile.defs}

def make(build):
    """The problem, or the error a constructor raised for an invalid value."""
    try:
        return build()
    except Exception as error:  # noqa: BLE001
        return error


cases = [
    ${CASES.map((wireCase) => `make(lambda: ${wireCase.py})`).join(",\n    ")},
]
out = []
for error in cases:
    calls = []
    status, headers, body = e.problem_response(
        error, request_id="${REQUEST_ID}", on_internal=lambda cause, rid: calls.append(rid)${profile.kwargs})
    out.append({"status": status, "headers": {k.lower(): v for k, v in headers.items()}, "body": body,
                "notified": len(calls)})
print(json.dumps(out))
`;

/** The vendor field `x-acme.legacyCode` of a code of the fixture, or null. */
function legacyCode(code: string): unknown {
  const registry: unknown = JSON.parse(FIXTURE);
  const codes = isObject(registry) ? registry["codes"] : undefined;
  const def = isObject(codes) ? codes[code] : undefined;
  const acme = isObject(def) ? def["x-acme"] : undefined;
  return isObject(acme) ? (acme["legacyCode"] ?? null) : null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TS_PROFILE: CreateProblemsOptions<ErrorRegistry> = {
  instancePrefix: "urn:acme:request:",
  emptyMembers: true,
  contentType: "application/problem+json; charset=utf-8",
  members: (problem) => {
    if (problem.code === "upload.too_large") throw new Error("members failed");
    return { legacyCode: legacyCode(problem.code), type: "spoof", ab: 1, zz_top: "x" };
  },
  fieldMembers: (field) => ({ legacyCode: legacyCode(field.code), code: "spoof" }),
};

const GO_PROFILE: GoProfile = {
  decls: `
func legacy(code e.Code) any {
	var acme struct {
		LegacyCode *int \`json:"legacyCode"\`
	}
	raw, ok := e.Registry[code].Extensions["x-acme"]
	if ok && json.Unmarshal(raw, &acme) == nil && acme.LegacyCode != nil {
		return *acme.LegacyCode
	}
	return nil
}

func members(p *e.Problem) map[string]any {
	if p.Code == e.CodeUploadTooLarge {
		panic("members failed")
	}
	return map[string]any{"legacyCode": legacy(p.Code), "type": "spoof", "ab": 1, "zz_top": "x"}
}

func fieldMembers(f e.FieldError) map[string]any {
	return map[string]any{"legacyCode": legacy(f.Code), "code": "spoof"}
}
`,
  options: `, InstancePrefix: "urn:acme:request:", EmptyMembers: true,
			ContentType: "application/problem+json; charset=utf-8", Members: members, FieldMembers: fieldMembers`,
};

const PY_PROFILE: PyProfile = {
  defs: `

def legacy(code):
    meta = e.REGISTRY.get(code)
    acme = meta.extensions.get("x-acme") if meta is not None else None
    return acme.get("legacyCode") if isinstance(acme, dict) else None


def members(problem):
    if problem.code == "upload.too_large":
        raise RuntimeError("members failed")
    return {"legacyCode": legacy(problem.code), "type": "spoof", "ab": 1, "zz_top": "x"}


def field_members(field):
    return {"legacyCode": legacy(field.code), "code": "spoof"}
`,
  kwargs: `,
        instance_prefix="urn:acme:request:", empty_members=True,
        content_type="application/problem+json; charset=utf-8", members=members,
        field_members=field_members`,
};

/** A service package with its own Code, FieldError, constructors and problem writer. */
const OWN_GO = `package apierr

import (
	"encoding/json"
	"fmt"
)

// Code is the service's own error code type.
type Code string

// FieldError is the service's own field error.
type FieldError struct {
	Field string
	Code  Code
}

// Problem is the service's own problem.
type Problem struct {
	Code   Code
	Params any
}

func (p *Problem) Error() string { return string(p.Code) }

// NewAuthEmailTaken is the service's own constructor.
func NewAuthEmailTaken(p AuthEmailTakenParams) *Problem {
	return &Problem{Code: CodeAuthEmailTaken, Params: p}
}

// Write renders a problem with the service's own profile, from the generated Registry.
func Write(p *Problem) ([]byte, error) {
	meta, ok := Registry[p.Code]
	if !ok {
		return nil, fmt.Errorf("unknown code %q", p.Code)
	}
	var acme struct {
		LegacyCode int \`json:"legacyCode"\`
	}
	if err := json.Unmarshal(meta.Extensions["x-acme"], &acme); err != nil {
		return nil, err
	}
	return json.Marshal(map[string]any{
		"type": TypeBase + string(p.Code), "title": meta.Title, "status": meta.Status,
		"code": p.Code, "legacyCode": acme.LegacyCode,
	})
}
`;

const OWN_GO_MAIN = `package main

import (
	"encoding/json"
	"os"

	e "owntest/apierr"
)

func main() {
	written, err := e.Write(e.NewAuthEmailTaken(e.AuthEmailTakenParams{Email: "taken@example.com"}))
	if err != nil {
		panic(err)
	}
	params, err := json.Marshal(e.AuthEmailTakenParams{Email: "taken@example.com"})
	if err != nil {
		panic(err)
	}
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
		"header":   e.ContractHeader,
		"typeBase": e.TypeBase,
		"codes":    len(e.Registry),
		"acme":     e.Registry[e.CodeAuthEmailTaken].Extensions["x-acme"],
		"items":    e.Registry[e.CodeOrdersUnavailable].Params[0],
		"params":   json.RawMessage(params),
		"written":  json.RawMessage(written),
	})
}
`;

/** The service's own params types, next to OWN_GO, for a registry file without params structs. */
const OWN_GO_PARAMS = `package apierr

// AuthEmailTakenParams is the service's own params type.
type AuthEmailTakenParams struct {
	Email string \`json:"email"\`
}

// Money and DateTime are the service's own types of the same names as typedintl's.
type Money struct{ Minor int64 }

// DateTime is an instant, as the service sends it.
type DateTime string
`;

/** A service package of its own types, imported by the mapped registry file. */
const ACME_TYPES_GO = `package types

// MoneyMinor is an amount in minor units.
type MoneyMinor struct {
	Amount   int64  \`json:"amount"\`
	Currency string \`json:"currency"\`
}
`;

const MAPPED_GO_MAIN = `package main

import (
	"encoding/json"
	"os"
	"time"

	e "example.com/acme/apierr"
	"example.com/acme/types"
)

func main() {
	changed := time.Date(2026, 9, 30, 12, 0, 0, 0, time.UTC)
	price := e.BillingPriceChangedParams{
		Currency:  "EUR",
		Tier:      e.PlanTierPro,
		Total:     types.MoneyMinor{Amount: 1999, Currency: "EUR"},
		ChangedAt: &changed,
	}
	quota := e.BillingQuotaExceededParams{Limit: 10, RetryIn: 90 * time.Second, Used: 10.5}
	upload := e.UploadTooLargeParams{Size: 2048}
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"price": price, "quota": quota, "upload": upload})
}
`;

/**
 * Allocations of RenderProblem without profile options, pinned at what the writer took before
 * the options existed: setting none must cost nothing. testing.AllocsPerRun, so no timing.
 */
const GO_ALLOCS_TEST = `package apierrors

import (
	"encoding/json"
	"errors"
	"sync"
	"testing"
)

func TestEnumMarshalJSON(t *testing.T) {
	values := map[string][]json.Marshaler{
		"length_unit": {LengthUnitCharacters, LengthUnitItems},
		"plan_tier":   {PlanTierEnterprise, PlanTierFree, PlanTierPro},
	}
	if len(Enums) != len(values) {
		t.Fatalf("Enums has %d enums, want %d", len(Enums), len(values))
	}
	for name, marshalers := range values {
		if len(Enums[name]) != len(marshalers) {
			t.Fatalf("Enums[%q] = %v", name, Enums[name])
		}
		for index, value := range marshalers {
			got, err := value.MarshalJSON()
			want, _ := json.Marshal(Enums[name][index])
			if err != nil || string(got) != string(want) || cap(got) != len(got) {
				t.Errorf("%s %d: %s (cap %d), %v; want %s", name, index, got, cap(got), err, want)
			}
			if allocs := testing.AllocsPerRun(200, func() { _, _ = value.MarshalJSON() }); allocs != 1 {
				t.Errorf("%s %d: MarshalJSON allocates %.0f times, want 1", name, index, allocs)
			}
		}
	}
	if _, err := json.Marshal(struct{ Tier PlanTier }{"gold"}); err == nil {
		t.Error("an unknown value was encoded")
	}
	out, err := json.Marshal(struct {
		Tier PlanTier \`json:"tier"\`
	}{PlanTierPro})
	if err != nil || string(out) != \`{"tier":"pro"}\` {
		t.Errorf("%s, %v", out, err)
	}
}

// A caller may write to what MarshalJSON returns: no later marshal, here or in another
// goroutine, sees it. Run with -race.
func TestEnumMarshalJSONOwned(t *testing.T) {
	var wg sync.WaitGroup
	for worker := range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 500 {
				got, err := LengthUnitCharacters.MarshalJSON()
				if err != nil || string(got) != \`"characters"\` {
					t.Errorf("worker %d: %s, %v", worker, got, err)
					return
				}
				got[1] = 'C'
				got = append(got[:0], "overwritten"...)
				out, err := json.Marshal(map[string]any{"u": LengthUnitCharacters, "t": PlanTierPro})
				if err != nil || string(out) != \`{"t":"pro","u":"characters"}\` {
					t.Errorf("worker %d: %s, %v (after writing %s)", worker, out, err, got)
					return
				}
			}
		}()
	}
	wg.Wait()
}

func BenchmarkEnumMarshalJSON(b *testing.B) {
	value := PlanTierEnterprise
	b.ReportAllocs()
	for b.Loop() {
		if _, err := value.MarshalJSON(); err != nil {
			b.Fatal(err)
		}
	}
}

func TestRenderAllocations(t *testing.T) {
	fields := NewValidationFailed().WithFields(
		FieldValidationMinLength("name", ValidationMinLengthParams{Min: 3}),
		FieldValidationMinLength("email", ValidationMinLengthParams{Min: 5}),
		FieldAuthEmailTaken("email", AuthEmailTakenParams{Email: "a@example.com"}),
	)
	cases := []struct {
		name string
		err  error
		max  float64
	}{
		{"3 field errors", fields, 60},
		{"simple", NewAuthEmailTaken(AuthEmailTakenParams{Email: "a@example.com"}), 29},
		{"unknown error", errors.New("boom"), 15},
	}
	for _, c := range cases {
		allocs := testing.AllocsPerRun(200, func() { RenderProblem(c.err, "req_fixed", WriteOptions{}) })
		t.Logf("%s: %.0f allocs", c.name, allocs)
		if allocs > c.max {
			t.Errorf("%s: %.0f allocs, more than %.0f", c.name, allocs, c.max)
		}
	}
}
`;

const obj = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});

/** Member order of a document and of each errors[] entry (params keep their own order). */
function order(rendered: Rendered | undefined): unknown {
  const body = obj(rendered?.body);
  const errors: unknown[] = Array.isArray(body["errors"]) ? body["errors"] : [];
  return [Object.keys(body), errors.map((entry) => Object.keys(obj(entry)))];
}

interface Rendered {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  /** How many times the internal-error hook was called. */
  readonly notified: number;
}

/** The canonical JSON is a complete registry (transport codes merged, defaults filled in). */
function isErrorRegistry(value: unknown): value is ErrorRegistry {
  return validateRegistry(value).length === 0;
}

/** createProblems over `registry` rendering `problem(code, params)` for each case. */
function tsRenderedFrom(registryText: string, cases: readonly TsCase[]): Rendered[] {
  const registry = toRegistryJson(JSON.parse(registryText));
  if (!isErrorRegistry(registry)) throw new TypeError("invalid registry");
  let notified = 0;
  const problems = createProblems(registry, {
    requestId: () => REQUEST_ID,
    onInternal: () => {
      notified += 1;
    },
  });
  const loose: LooseProblems = problems;
  return cases.map(([code, params, fields = []]) => {
    const errors = fields.map(([path, fieldCode, fieldParams]) =>
      loose.field(path, fieldCode, fieldParams),
    );
    const error = loose.problem(code, params, { fields: errors });
    notified = 0;
    const { status, headers, body } = problems.toBody(error);
    return { status, headers: Object.fromEntries(headers.entries()), body, notified };
  });
}

function tsRendered(profile: CreateProblemsOptions<ErrorRegistry> = {}): Rendered[] {
  const registry = toRegistryJson(JSON.parse(FIXTURE));
  if (!isErrorRegistry(registry)) throw new TypeError("invalid fixture");
  let notified = 0;
  const problems = createProblems(registry, {
    ...profile,
    requestId: () => REQUEST_ID,
    onInternal: () => {
      notified += 1;
    },
  });
  const loose: LooseProblems = problems;
  return CASES.map((wireCase) => {
    const error = wireCase.ts(loose);
    notified = 0;
    const { status, headers, body } = problems.toBody(error);
    return { status, headers: Object.fromEntries(headers.entries()), body, notified };
  });
}

/** Parsed output with generated request ids normalized. */
function parseRendered(output: string): Rendered[] {
  const parsed: unknown = JSON.parse(output.replaceAll(/req_[0-9a-f]{12}/gu, REQUEST_ID));
  if (!Array.isArray(parsed)) throw new TypeError(`not an array: ${output}`);
  return parsed.filter((item): item is Rendered => typeof item === "object" && item !== null);
}

/**
 * Ill-typed params that only Python can express (Go's static types rule them out): the Python
 * runtime rejects them like createProblems does (500 internal.unexpected, on_internal called).
 */
const PY_INVALID: readonly { readonly name: string; readonly py: string; readonly ts: TsCase }[] = [
  {
    name: "integer given a float",
    py: `e.billing_quota_exceeded(limit=1.5, used=0.0, retry_in=0, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: 1.5, used: 0, retryIn: 0, overLimit: false }],
  },
  {
    name: "integer given True (bool is not int)",
    py: `e.billing_quota_exceeded(limit=True, used=0.0, retry_in=0, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: true, used: 0, retryIn: 0, overLimit: false }],
  },
  {
    name: "number given True",
    py: `e.billing_quota_exceeded(limit=1, used=True, retry_in=0, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: 1, used: true, retryIn: 0, overLimit: false }],
  },
  {
    name: "number given a string",
    py: `e.billing_quota_exceeded(limit=1, used="1", retry_in=0, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: 1, used: "1", retryIn: 0, overLimit: false }],
  },
  {
    name: "number given NaN",
    py: `e.billing_quota_exceeded(limit=1, used=float("nan"), retry_in=0, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: 1, used: Number.NaN, retryIn: 0, overLimit: false }],
  },
  {
    name: "boolean given 1",
    py: `e.billing_quota_exceeded(limit=1, used=0.0, retry_in=0, over_limit=1)`,
    ts: ["billing.quota_exceeded", { limit: 1, used: 0, retryIn: 0, overLimit: 1 }],
  },
  {
    name: "duration given a float",
    py: `e.billing_quota_exceeded(limit=1, used=0.0, retry_in=1.5, over_limit=False)`,
    ts: ["billing.quota_exceeded", { limit: 1, used: 0, retryIn: 1.5, overLimit: false }],
  },
  {
    name: "string given an int",
    py: `e.auth_email_taken(email=5)`,
    ts: ["auth.email_taken", { email: 5 }],
  },
  {
    name: "money with a float amount",
    py: `e.billing_price_changed(total=e.Money(1.5, "THB"), currency="USD", tier="pro")`,
    ts: [
      "billing.price_changed",
      { total: { amountMinor: 1.5, currency: "THB" }, currency: "USD", tier: "pro" },
    ],
  },
  {
    name: "money given a dict",
    py: `e.billing_price_changed(total={"amountMinor": 1, "currency": "THB"}, currency="USD", tier="pro")`,
    ts: ["billing.price_changed", { total: 1, currency: "USD", tier: "pro" }],
  },
  {
    name: "currency given an int",
    py: `e.billing_price_changed(total=e.Money(1, "THB"), currency=5, tier="pro")`,
    ts: [
      "billing.price_changed",
      { total: { amountMinor: 1, currency: "THB" }, currency: 5, tier: "pro" },
    ],
  },
  {
    name: "enum given an int",
    py: `e.billing_price_changed(total=e.Money(1, "THB"), currency="USD", tier=1)`,
    ts: [
      "billing.price_changed",
      { total: { amountMinor: 1, currency: "THB" }, currency: "USD", tier: 1 },
    ],
  },
  {
    name: "datetime given a string",
    py: `e.billing_price_changed(total=e.Money(1, "THB"), currency="USD", tier="pro", changed_at="2026-01-01T00:00:00Z")`,
    ts: [
      "billing.price_changed",
      {
        total: { amountMinor: 1, currency: "THB" },
        currency: "USD",
        tier: "pro",
        changedAt: "2026-01-01",
      },
    ],
  },
  {
    name: "bytes given True",
    py: `e.upload_too_large(size=True)`,
    ts: ["upload.too_large", { size: true }],
  },
  {
    name: "list given a string",
    py: `e.orders_unavailable(items=[], tiers=[], tags="ab")`,
    ts: ["orders.unavailable", { items: [], tiers: [], tags: "ab" }],
  },
  {
    name: "list item of the wrong class",
    py: `e.orders_unavailable(items=[{"sku": "A", "quantity": 1}], tiers=[])`,
    ts: ["orders.unavailable", { items: [{ sku: 1, quantity: 1 }], tiers: [] }],
  },
];

/** Registry names that collide with Python keywords, builtins and runtime identifiers. */
const HOSTILE_NAMES = {
  name: "names",
  version: "1.0.0",
  domains: ["x", "none", "list"],
  enums: {
    none: ["a"],
    true: ["b"],
    false: ["c"],
    exception: ["d"],
    value_error: ["e"],
    type_error: ["f"],
    base_exception: ["g"],
    problem: ["h"],
    str: ["i"],
    type_var: ["j"],
  },
  codes: {
    "x.a": {
      status: 400,
      surface: "field",
      params: {
        list: { type: "list", of: { type: "string" } },
        str: { type: "integer" },
        int: { type: "number" },
        self: { type: "string" },
        _: { type: "string" },
        aB: { type: "string" },
        a_b: { type: "string" },
        None: { type: "string", optional: true },
        __class__: { type: "string" },
        isinstance: { type: "boolean" },
        type: { type: "enum", enum: "value_error" },
        id: { type: "string" },
        e: { type: "enum", enum: "none" },
        x: { type: "enum", enum: "exception" },
        datetime: { type: "datetime" },
        Money: { type: "money" },
      },
    },
    "x.b": {
      status: 400,
      params: {
        items: {
          type: "list",
          of: {
            type: "object",
            fields: {
              self: { type: "string" },
              wire: { type: "string" },
              to_wire: { type: "string" },
              __init__: { type: "string", optional: true },
              str: { type: "integer" },
              list: { type: "string" },
              int: { type: "enum", enum: "true" },
            },
          },
        },
      },
    },
    "none.x": { status: 409 },
    "list.x": { status: 400, params: { value_error: { type: "integer" } } },
  },
};

const NAMES_PY_CALLS = [
  `e.x_a(list=["q"], str=1, int=2.5, self="s", p_="u", a_b="1", a_b_2="2", none="n", class_="c",
        isinstance=True, type="e", id="i", e="a", x="d",
        datetime=datetime(2026, 1, 2, tzinfo=UTC), money=e.Money(5, "THB"))`,
  `e.none_x().with_fields(e.field_x_a("f", list=[], str=0, int=0.0, self="", p_="", a_b="",
        a_b_2="", class_="", isinstance=False, type="e", id="", e="a", x="d",
        datetime=datetime(2026, 1, 2, tzinfo=UTC), money=e.Money(0, "EUR")))`,
  `e.x_b(items=[e.XBItemsItem(self_="s", wire="w", to_wire_="t", str_=1, list_="l", int_="b", init="i")])`,
  `e.none_x()`,
  `e.list_x(value_error=3)`,
];

/** `[code, params, field errors]` rendered with createProblems. */
type TsCase = readonly [string, (object | undefined)?, (readonly [string, string, object])[]?];

const NAMES_TS: readonly TsCase[] = [
  [
    "x.a",
    {
      list: ["q"],
      str: 1,
      int: 2.5,
      self: "s",
      _: "u",
      aB: "1",
      a_b: "2",
      None: "n",
      __class__: "c",
      isinstance: true,
      type: "e",
      id: "i",
      e: "a",
      x: "d",
      datetime: "2026-01-02T00:00:00Z",
      Money: { amountMinor: 5, currency: "THB" },
    },
  ],
  [
    "none.x",
    undefined,
    [
      [
        "f",
        "x.a",
        {
          list: [],
          str: 0,
          int: 0,
          self: "",
          _: "",
          aB: "",
          a_b: "",
          __class__: "",
          isinstance: false,
          type: "e",
          id: "",
          e: "a",
          x: "d",
          datetime: "2026-01-02T00:00:00Z",
          Money: { amountMinor: 0, currency: "EUR" },
        },
      ],
    ],
  ],
  [
    "x.b",
    {
      items: [{ self: "s", wire: "w", to_wire: "t", __init__: "i", str: 1, list: "l", int: "b" }],
    },
  ],
  ["none.x"],
  ["list.x", { value_error: 3 }],
];

/** `python3 -m <tool>`, else `uvx` with the pinned version, else `undefined`. */
function pythonTool(tool: "mypy" | "ruff"): readonly string[] | undefined {
  if (spawnSync("python3", ["-m", tool, "--version"], { stdio: "ignore" }).status === 0) {
    return ["python3", "-m", tool];
  }
  const requirements = readFileSync(
    fileURLToPath(new URL("requirements.txt", import.meta.url)),
    "utf8",
  );
  const pinned = new RegExp(`^${tool}==\\S+$`, "mu").exec(requirements)?.[0] ?? tool;
  const uvx = ["uvx", "--from", pinned, tool];
  return spawnSync(uvx[0] ?? "uvx", [...uvx.slice(1), "--version"], { stdio: "ignore" }).status ===
    0
    ? uvx
    : undefined;
}

function runTool(tool: "mypy" | "ruff", args: readonly string[], cwd: string): void {
  const command = pythonTool(tool);
  if (command === undefined) {
    if (required)
      throw new Error(
        `${tool} is required (pip install -r packages/cli/test/codegen/requirements.txt)`,
      );
    console.warn(`[gen-errors-wire] ${tool} skipped: not installed`);
    return;
  }
  const result = spawnSync(command[0] ?? tool, [...command.slice(1), ...args], {
    cwd,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${tool} failed:\n${result.stdout}${result.stderr}`);
}

describe.skipIf(!toolchains && !required)("generated Go and Python (go + python3)", () => {
  it("render the same problem documents as createProblems for every param type", async () => {
    const goDir = await goModule(FIXTURE, goMain());
    expect(run("gofmt", ["-l", "apierrors"], goDir)).toBe("");
    run("go", ["vet", "./apierrors"], goDir);
    run("go", ["build", "-tags", "release", "./apierrors"], goDir);
    const go = parseRendered(run("go", ["run", "."], goDir));
    const pyDir = await pyModule(FIXTURE, pyMain());
    const py = parseRendered(run("python3", ["main.py"], pyDir));
    const ts = tsRendered();
    expect(ts).toHaveLength(CASES.length);
    CASES.forEach((wireCase, index) => {
      expect({ case: wireCase.name, ...go[index] }).toEqual({ case: wireCase.name, ...ts[index] });
      expect({ case: wireCase.name, ...py[index] }).toEqual({ case: wireCase.name, ...ts[index] });
    });
    const leaked = [JSON.stringify(go), JSON.stringify(py)].some((text) =>
      text.includes("hunter2"),
    );
    expect(leaked).toBe(false);
  }, 180_000);

  it("apply the same wire profile options as createProblems, member order included", async () => {
    // An established profile: its own instance prefix, always-present empty members, a charset
    // and an extension member read from the code's vendor field. Hooks that name a standard
    // member or an invalid name are ignored; a failing hook gives internal.unexpected.
    const goDir = await goModule(FIXTURE, goMain(GO_PROFILE));
    run("go", ["vet", "."], goDir);
    const go = parseRendered(run("go", ["run", "."], goDir));
    const py = parseRendered(
      run("python3", ["main.py"], await pyModule(FIXTURE, pyMain(PY_PROFILE))),
    );
    const ts = tsRendered(TS_PROFILE);
    CASES.forEach((wireCase, index) => {
      const expected = { case: wireCase.name, ...ts[index], order: order(ts[index]) };
      expect({ case: wireCase.name, ...go[index], order: order(go[index]) }).toEqual(expected);
      expect({ case: wireCase.name, ...py[index], order: order(py[index]) }).toEqual(expected);
    });
    const taken = ts[0]?.body;
    expect(taken).toMatchObject({
      instance: `urn:acme:request:${REQUEST_ID}`,
      params: { email: "taken@example.com" },
      errors: [],
      retryAfter: null,
      legacyCode: 1001,
      zz_top: "x",
    });
    expect(Object.keys(taken ?? {}).slice(-2)).toEqual(["legacyCode", "zz_top"]);
    expect(ts[0]?.headers["content-type"]).toBe("application/problem+json; charset=utf-8");
    // The failing hook (upload.too_large) leaves internal.unexpected without extensions.
    const failed = ts[CASES.findIndex((wireCase) => wireCase.name.startsWith("bytes"))]?.body;
    expect(failed).toMatchObject({ code: "internal.unexpected", params: {}, errors: [] });
    expect(failed).not.toHaveProperty("legacyCode");
  }, 180_000);

  it("--runtime none --code-type compiles in a package with its own Code, FieldError and New*", async () => {
    const dir = tempDir();
    const sources = createMemorySourceProvider({ "r.json": FIXTURE });
    const result = await generateErrors(sources, {
      lang: "go",
      registry: "r.json",
      out: "apierr/contract_gen.go",
      package: "apierr",
      runtime: "none",
      codeType: "Code",
    });
    expect(result.issues).toEqual([]);
    expect(result.files).toEqual([]);
    expect(result.content).not.toMatch(/^func New|^type (Code|FieldError|Problem|WriteOptions) /mu);
    mkdirSync(join(dir, "apierr"));
    writeFileSync(join(dir, "apierr/contract_gen.go"), result.content);
    writeFileSync(join(dir, "apierr/own.go"), OWN_GO);
    writeFileSync(join(dir, "go.mod"), "module owntest\n\ngo 1.24\n");
    writeFileSync(join(dir, "main.go"), OWN_GO_MAIN);
    expect(run("gofmt", ["-l", "."], dir)).toBe("");
    run("go", ["vet", "./..."], dir);
    const out: unknown = JSON.parse(run("go", ["run", "."], dir));
    expect(out).toEqual({
      header: "codegen-api@2.1.0",
      typeBase: "https://errors.example.com/",
      codes: Object.keys(obj(toRegistryJson(JSON.parse(FIXTURE))["codes"])).length,
      acme: {
        aliases: ["EMAIL_TAKEN", "<dup>"],
        legacyCode: 1001,
        public: false,
        replaced: null,
        weight: 0.5,
      },
      items: {
        Name: "items",
        Type: "list",
        Enum: "",
        Optional: false,
        Of: {
          Name: "",
          Type: "object",
          Enum: "",
          Optional: false,
          Of: null,
          Fields: [
            {
              Name: "quantity",
              Type: "integer",
              Enum: "",
              Optional: false,
              Of: null,
              Fields: null,
            },
            { Name: "sku", Type: "string", Enum: "", Optional: false, Of: null, Fields: null },
            {
              Name: "kind",
              Type: "enum",
              Enum: "plan_tier",
              Optional: true,
              Of: null,
              Fields: null,
            },
            { Name: "price", Type: "money", Enum: "", Optional: true, Of: null, Fields: null },
            { Name: "until", Type: "datetime", Enum: "", Optional: true, Of: null, Fields: null },
          ],
        },
        Fields: null,
      },
      params: { email: "taken@example.com" },
      written: {
        type: "https://errors.example.com/auth.email_taken",
        title: "Email already registered",
        status: 409,
        code: "auth.email_taken",
        legacyCode: 1001,
      },
    });
  }, 180_000);

  it("RenderProblem without options allocates no more than before the options, and enum values encode in one allocation, owned by the caller", async () => {
    const dir = await goModule(FIXTURE, "package main\n\nfunc main() {}\n");
    writeFileSync(join(dir, "apierrors/alloc_test.go"), GO_ALLOCS_TEST);
    expect(run("gofmt", ["-l", "."], dir)).toBe("");
    const out = run(
      "go",
      [
        "test",
        "-count=1",
        "-run",
        "TestRenderAllocations|TestEnumMarshalJSON$",
        "-bench",
        "BenchmarkEnumMarshalJSON",
        "-benchtime",
        "1000x",
        "-v",
        "./apierrors",
      ],
      dir,
    );
    expect(out).toMatch(/3 field errors: \d+ allocs/u);
    expect(out).toMatch(/--- PASS: TestEnumMarshalJSON/u);
    expect(out).toMatch(
      /BenchmarkEnumMarshalJSON\S*\s+1000\s+\S+ ns\/op\s+16 B\/op\s+1 allocs\/op/u,
    );
    const raced = run(
      "go",
      ["test", "-race", "-run", "TestEnumMarshalJSONOwned", "-v", "./apierrors"],
      dir,
    );
    expect(raced).toMatch(/--- PASS: TestEnumMarshalJSONOwned/u);
  }, 240_000);

  it("--params none compiles in a package with its own New<Code> and params types", async () => {
    const dir = tempDir();
    const sources = createMemorySourceProvider({ "r.json": FIXTURE });
    const result = await generateErrors(sources, {
      lang: "go",
      registry: "r.json",
      out: "apierr/contract_gen.go",
      package: "apierr",
      runtime: "none",
      codeType: "Code",
      params: "none",
    });
    expect(result.issues).toEqual([]);
    expect(result.content).not.toMatch(/Params struct|^type (DateTime|Money) /mu);
    mkdirSync(join(dir, "apierr"));
    writeFileSync(join(dir, "apierr/contract_gen.go"), result.content);
    writeFileSync(join(dir, "apierr/own.go"), OWN_GO);
    writeFileSync(join(dir, "apierr/own_params.go"), OWN_GO_PARAMS);
    writeFileSync(join(dir, "go.mod"), "module owntest\n\ngo 1.24\n");
    writeFileSync(join(dir, "main.go"), OWN_GO_MAIN);
    expect(run("gofmt", ["-l", "."], dir)).toBe("");
    run("go", ["vet", "./..."], dir);
    const out: unknown = JSON.parse(run("go", ["run", "."], dir));
    expect(out).toMatchObject({
      header: "codegen-api@2.1.0",
      // The registry metadata still describes every param.
      items: { Name: "items", Type: "list", Of: { Type: "object" } },
      params: { email: "taken@example.com" },
      written: { code: "auth.email_taken", legacyCode: 1001, status: 409 },
    });
  }, 180_000);

  it("--go-type compiles with time.Time, time.Duration and a type of the service", async () => {
    const dir = tempDir();
    const sources = createMemorySourceProvider({ "r.json": FIXTURE });
    const result = await generateErrors(sources, {
      lang: "go",
      registry: "r.json",
      out: "apierr/contract_gen.go",
      package: "apierr",
      runtime: "none",
      goTypes: {
        datetime: "time.Time",
        duration_seconds: "time.Duration",
        money: "example.com/acme/types.MoneyMinor",
        bytes: "int64",
        currency: "string",
      },
    });
    expect(result.issues).toEqual([]);
    for (const sub of ["apierr", "types"]) mkdirSync(join(dir, sub));
    writeFileSync(join(dir, "apierr/contract_gen.go"), result.content);
    writeFileSync(join(dir, "types/types.go"), ACME_TYPES_GO);
    writeFileSync(join(dir, "go.mod"), "module example.com/acme\n\ngo 1.24\n");
    writeFileSync(join(dir, "main.go"), MAPPED_GO_MAIN);
    expect(run("gofmt", ["-l", "."], dir)).toBe("");
    run("go", ["vet", "./..."], dir);
    const out: unknown = JSON.parse(run("go", ["run", "."], dir));
    // The service's types encode themselves (time.Duration in nanoseconds: a service converts it
    // to the seconds of the wire when it writes the problem); the generated file only names them.
    expect(out).toEqual({
      price: {
        currency: "EUR",
        tier: "pro",
        total: { amount: 1999, currency: "EUR" },
        changedAt: "2026-09-30T12:00:00Z",
      },
      quota: { limit: 10, overLimit: false, retryIn: 90_000_000_000, used: 10.5 },
      upload: { size: 2048 },
    });
  }, 180_000);

  it("--runtime none gives a Python data module that type-checks and runs", async () => {
    const sources = createMemorySourceProvider({ "r.json": FIXTURE });
    const full = await generateErrors(sources, { lang: "py", registry: "r.json" });
    const result = await generateErrors(sources, {
      lang: "py",
      registry: "r.json",
      runtime: "none",
    });
    expect(result.issues).toEqual([]);
    expect(result.content).not.toMatch(/^def |^class (Problem|FieldError|Money)\b|_ENUM_VALUES/mu);
    expect(result.content.length).toBeLessThan(full.content.length / 2);
    const dir = tempDir();
    writeFileSync(join(dir, "apierrors.py"), result.content);
    writeFileSync(
      join(dir, "main.py"),
      `import json

import apierrors as e

meta = e.REGISTRY["auth.email_taken"]
items = e.REGISTRY["orders.unavailable"].params[0]
params: e.AuthEmailTakenParams = {"email": "taken@example.com"}
print(json.dumps({
    "header": e.CONTRACT_HEADER,
    "acme": meta.extensions["x-acme"],
    "items": [items.name, items.type, items.of.type if items.of else None,
              [field.name for field in items.of.fields] if items.of else None],
    "params": params,
    "runtime": hasattr(e, "problem_response") or hasattr(e, "auth_email_taken"),
    "enums": e.ENUMS,
}))
`,
    );
    runTool("mypy", ["--strict", "--python-version", "3.11", "apierrors.py", "main.py"], dir);
    runTool("ruff", ["check", "--no-cache", "apierrors.py"], dir);
    expect(JSON.parse(run("python3", ["main.py"], dir))).toEqual({
      header: "codegen-api@2.1.0",
      acme: {
        aliases: ["EMAIL_TAKEN", "<dup>"],
        legacyCode: 1001,
        public: false,
        replaced: null,
        weight: 0.5,
      },
      items: ["items", "list", "object", ["quantity", "sku", "kind", "price", "until"]],
      params: { email: "taken@example.com" },
      runtime: false,
      enums: { length_unit: ["characters", "items"], plan_tier: ["enterprise", "free", "pro"] },
    });
  }, 180_000);

  it("runtime-less output declares only the wire types its params use", async () => {
    // A money param and nothing else: Money keeps its currency check, no other wire type is
    // declared, and a registry without enums or money declares none of their helpers either.
    const lean = JSON.stringify({
      name: "lean-api",
      version: "1.0.0",
      typeBase: "https://errors.example.com/",
      domains: ["billing"],
      codes: {
        "billing.charge_failed": { status: 402, params: { total: { type: "money" } } },
        "billing.down": { status: 503 },
      },
    });
    const bare = JSON.stringify({
      name: "bare-api",
      version: "1.0.0",
      typeBase: "https://errors.example.com/",
      domains: ["billing"],
      codes: { "billing.down": { status: 503 } },
    });
    const sources = createMemorySourceProvider({ "lean.json": lean, "bare.json": bare });
    const wire = ["DateTime", "Date", "DateOf", "DurationSeconds", "Money", "Bytes", "Currency"];
    const helpers = ["typedintlIsCurrency", "typedintlEnumError", "typedintlMarshalJSON"];
    const cases = [
      ["lean.json", ["Money", "typedintlIsCurrency"]],
      ["bare.json", []],
    ] as const;
    const check = async ([registry, wanted]: (typeof cases)[number]): Promise<void> => {
      const go = await generateErrors(sources, {
        lang: "go",
        registry,
        out: "lean/lean_gen.go",
        package: "lean",
        runtime: "none",
      });
      expect(go.issues).toEqual([]);
      const names = new Set(declared(go.content));
      expect([...wire, ...helpers].filter((name) => names.has(name))).toEqual(wanted);
      expect(go.content).toContain("var Enums = map[string][]string{}");
      const dir = tempDir();
      mkdirSync(join(dir, "lean"));
      writeFileSync(join(dir, "lean/lean_gen.go"), go.content);
      writeFileSync(join(dir, "go.mod"), "module leantest\n\ngo 1.24\n");
      expect(run("gofmt", ["-l", "."], dir)).toBe("");
      run("go", ["vet", "./..."], dir);
      const py = await generateErrors(sources, { lang: "py", registry, runtime: "none" });
      expect(py.content.includes("class MoneyWire")).toBe(wanted.length > 0);
      writeFileSync(join(dir, "lean.py"), py.content);
      runTool("mypy", ["--strict", "--python-version", "3.11", "lean.py"], dir);
      runTool("ruff", ["check", "--no-cache", "lean.py"], dir);
      expect(run("python3", ["-c", "import lean; print(dict(lean.ENUMS))"], dir).trim()).toBe("{}");
    };
    await Promise.all(cases.map((item) => check(item)));
  }, 180_000);

  it("round-trip hostile registry strings unchanged and compile", async () => {
    const registry = JSON.stringify(hostileRegistry(HOSTILE));
    const goDir = await goModule(
      registry,
      `package main

import (
	"encoding/json"
	"os"

	e "wiretest/apierrors"
)

func main() {
	m := e.Registry[e.CodeAuthEmailTaken]
	_ = json.NewEncoder(os.Stdout).Encode([]string{m.Title, m.Surface, e.TypeBase, e.Registry[e.CodeAuthOld].Deprecated.Reason})
}
`,
    );
    expect(run("gofmt", ["-l", "apierrors"], goDir)).toBe("");
    run("go", ["vet", "./apierrors"], goDir);
    const pyDir = await pyModule(
      registry,
      `import json
import apierrors as e
m = e.REGISTRY["auth.email_taken"]
old = e.REGISTRY["auth.old"].deprecated
assert old is not None
print(json.dumps([m.title, m.surface, e.TYPE_BASE, old.reason]))
`,
    );
    const expected = [HOSTILE, HOSTILE, 'https://errors.example.com/"+\\', HOSTILE];
    expect(JSON.parse(run("go", ["run", "."], goDir))).toEqual(expected);
    expect(JSON.parse(run("python3", ["main.py"], pyDir))).toEqual(expected);
  }, 180_000);

  it("Python rejects ill-typed params like createProblems (500, on_internal called)", async () => {
    const main = `import json
from datetime import UTC, datetime

import apierrors as e


def make(build):
    try:
        return build()
    except Exception as error:  # noqa: BLE001
        return error


cases = [
    ${PY_INVALID.map((item) => `make(lambda: ${item.py})`).join(",\n    ")},
]
out = []
for error in cases:
    calls = []
    status, headers, body = e.problem_response(
        error, request_id="${REQUEST_ID}", on_internal=lambda cause, rid: calls.append(rid))
    out.append({"status": status, "headers": {k.lower(): v for k, v in headers.items()},
                "body": body, "notified": len(calls)})
print(json.dumps(out))
`;
    const py = parseRendered(run("python3", ["main.py"], await pyModule(FIXTURE, main)));
    const ts = tsRenderedFrom(
      FIXTURE,
      PY_INVALID.map((item) => item.ts),
    );
    PY_INVALID.forEach((item, index) => {
      expect({ case: item.name, ...ts[index] }).toMatchObject({ case: item.name, status: 500 });
      expect({ case: item.name, ...py[index] }).toEqual({ case: item.name, ...ts[index] });
    });
  }, 180_000);

  it("Go refuses undeclared enum values and cyclic params; Python's problem_response never raises", async () => {
    const goDir = await goModule(
      FIXTURE,
      `package main

import (
	"encoding/json"
	"os"

	e "wiretest/apierrors"
)

func main() {
	bad, _, _ := e.RenderProblem(e.NewBillingPriceChanged(e.BillingPriceChangedParams{
		Total: e.Money{AmountMinor: 1, Currency: "THB"}, Currency: "USD", Tier: e.PlanTier("platinum"),
	}), "", e.WriteOptions{})
	good, _, _ := e.RenderProblem(e.NewBillingPriceChanged(e.BillingPriceChangedParams{
		Total: e.Money{AmountMinor: 1, Currency: "THB"}, Currency: "USD", Tier: e.PlanTierPro,
	}), "", e.WriteOptions{})
	cyclic := map[string]any{}
	cyclic["self"] = cyclic
	cycle, _, _ := e.RenderProblem(&e.Problem{Code: e.CodeAuthEmailTaken, Params: cyclic}, "", e.WriteOptions{})
	_ = json.NewEncoder(os.Stdout).Encode([]int{bad, good, cycle})
}
`,
    );
    expect(JSON.parse(run("go", ["run", "."], goDir))).toEqual([500, 409, 500]);
    const pyDir = await pyModule(
      FIXTURE,
      `import json
import apierrors as e

ok = e.auth_email_taken(email="a@b.c")
cyclic = {}
cyclic["self"] = cyclic
deep = []
for _ in range(100_000):
    deep = [deep]
out = []
for build in [
    lambda: e.problem_response(ok, request_id=123),
    lambda: e.problem_response(ValueError("x"), request_id=123),
    lambda: e.problem_response(ok, type_base=None),
    lambda: e.problem_response(e.Problem(code="auth.email_taken", params=cyclic)),
    lambda: e.problem_response(e.Problem(code="auth.email_taken", params={"email": deep})),
    lambda: e.problem_response(e.Problem(code="auth.email_taken", fields=("x",))),
    lambda: e.problem_response(
        e.billing_price_changed(total=e.Money(1, "THB"), currency="USD", tier="platinum")
    ),
]:
    try:
        status, _, body = build()
        out.append([status, body["type"].startswith(e.TYPE_BASE), body.get("instance", "")[:4]])
    except BaseException as error:  # noqa: BLE001
        out.append(["raised", type(error).__name__])
print(json.dumps(out))
`,
    );
    expect(JSON.parse(run("python3", ["main.py"], pyDir))).toEqual([
      [409, true, ""],
      [500, true, "urn:"],
      [409, true, ""],
      [500, true, "urn:"],
      [500, true, "urn:"],
      [500, true, "urn:"],
      ["raised", "ValueError"],
    ]);
  }, 180_000);

  it("rejects 1xx and 3xx statuses before generating", async () => {
    const results = await Promise.all(
      [102, 304].map((status) => {
        const registry = {
          name: "s",
          version: "1.0.0",
          domains: ["a"],
          codes: { "a.x": { status } },
        };
        const sources = createMemorySourceProvider({ "r.json": JSON.stringify(registry) });
        return generateErrors(sources, { lang: "py", registry: "r.json" });
      }),
    );
    for (const result of results) {
      expect(result.issues.map((issue) => issue.message)).toEqual([
        "must be an HTTP error status between 400 and 599",
      ]);
    }
  });

  it("registry names that collide with Python keywords, builtins and the runtime compile and run", async () => {
    const registry = JSON.stringify(HOSTILE_NAMES);
    const pyDir = await pyModule(
      registry,
      `import json
from datetime import UTC, datetime

import apierrors as e

cases = [
    ${NAMES_PY_CALLS.join(",\n    ")},
]
out = []
for error in cases:
    status, headers, body = e.problem_response(error, request_id="${REQUEST_ID}")
    out.append({"status": status, "headers": {k.lower(): v for k, v in headers.items()},
                "body": body, "notified": 0})
print(json.dumps(out))
`,
    );
    runTool("mypy", ["--strict", "--python-version", "3.11", "apierrors.py", "main.py"], pyDir);
    runTool("ruff", ["check", "--no-cache", "apierrors.py"], pyDir);
    const py = parseRendered(run("python3", ["main.py"], pyDir));
    const ts = tsRenderedFrom(registry, NAMES_TS);
    expect(py).toEqual(ts);
    expect(py.map((item) => item.status)).toEqual([400, 409, 400, 409, 400]);

    const goDir = await goModule(
      registry,
      `package main

import (
	"encoding/json"
	"os"
	"time"

	e "wiretest/apierrors"
)

func ptr[T any](v T) *T { return &v }

func main() {
	p := e.NewXA(e.XAParams{List: []string{"q"}, Str: 1, Int: 2.5, Self: "s", P: "u", AB: "1", AB2: "2", None: ptr("n"),
		Class: "c", Isinstance: true, Type: e.ValueErrorE, ID: "i", E: e.NoneA, X: e.ExceptionD,
		Datetime: e.DateTime(time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)), Money: e.Money{AmountMinor: 5, Currency: "THB"}})
	b := e.NewXB(e.XBParams{Items: []e.XBItemsItem{{Self: "s", Wire: "w", ToWire: "t", Str: 1, List: "l", Int: e.TrueB, Init: ptr("i")}}})
	out := []json.RawMessage{}
	for _, err := range []error{p, b, e.NewNoneX(), e.NewListX(e.ListXParams{ValueError: 3})} {
		_, _, body := e.RenderProblem(err, "${REQUEST_ID}", e.WriteOptions{})
		out = append(out, body)
	}
	_ = json.NewEncoder(os.Stdout).Encode(out)
}
`,
    );
    expect(run("gofmt", ["-l", "."], goDir)).toBe("");
    run("go", ["vet", "./..."], goDir);
    run("go", ["build", "-tags", "release", "./..."], goDir);
    const go: unknown = JSON.parse(run("go", ["run", "."], goDir));
    expect(go).toEqual([ts[0]?.body, ts[2]?.body, ts[3]?.body, ts[4]?.body]);
  }, 180_000);

  it("render instance as a valid URN and give registered 5xx a request id, like createProblems", async () => {
    // A scoped contract name and a request id with spaces, slashes, colons, % and non-ASCII.
    const registry = JSON.stringify({ ...JSON.parse(FIXTURE), name: "@acme/codegen-api" });
    const hostileId = "req 1/ä:%!'()*~";
    const expectedInstance =
      "urn:typedintl:%40acme%2Fcodegen-api:request:req%201%2F%C3%A4%3A%25!'()*~";
    const goDir = await goModule(
      registry,
      `package main

import (
	"encoding/json"
	"os"

	e "wiretest/apierrors"
)

func main() {
	_, _, hostile := e.RenderProblem(e.NewAuthEmailTaken(e.AuthEmailTakenParams{Email: "a@b.c"}), ${JSON.stringify(hostileId)}, e.WriteOptions{})
	logged := ""
	opts := e.WriteOptions{OnInternal: func(_ error, id string) { logged = id }}
	_, _, down := e.RenderProblem(e.NewBillingProviderDown(), "", opts)
	_ = json.NewEncoder(os.Stdout).Encode([]any{json.RawMessage(hostile), json.RawMessage(down), logged})
}
`,
    );
    const pyDir = await pyModule(
      registry,
      `import json
import apierrors as e
_, _, hostile = e.problem_response(e.auth_email_taken(email="a@b.c"), request_id=${JSON.stringify(hostileId)})
logged = []
_, _, down = e.problem_response(e.billing_provider_down(), on_internal=lambda _c, rid: logged.append(rid))
print(json.dumps([hostile, down, logged[0]]))
`,
    );
    const json = toRegistryJson(JSON.parse(registry));
    if (!isErrorRegistry(json)) throw new TypeError("invalid registry");
    let logged = "";
    const problems = createProblems(json, {
      onInternal: (_cause, id) => {
        logged = id;
      },
    });
    const loose: LooseProblems = problems;
    const tsHostile = createProblems(json, { requestId: () => hostileId }).toBody(
      loose.problem("auth.email_taken", { email: "a@b.c" }),
    ).body;
    const tsDown = problems.toBody(loose.problem("billing.provider_down")).body;
    for (const output of [run("go", ["run", "."], goDir), run("python3", ["main.py"], pyDir)]) {
      const rendered: unknown = JSON.parse(output);
      if (!Array.isArray(rendered)) throw new TypeError(output);
      const items: readonly unknown[] = rendered;
      const [hostile, down, id] = items;
      expect(hostile).toEqual(tsHostile);
      expect(hostile).toMatchObject({ instance: expectedInstance, requestId: hostileId });
      // Generated ids differ per run: same shape, instance built from the id onInternal got.
      expect(id).toMatch(/^req_[0-9a-f]{12}$/u);
      expect(down).toEqual({
        ...tsDown,
        requestId: id,
        instance: `urn:typedintl:%40acme%2Fcodegen-api:request:${String(id)}`,
      });
    }
    expect(tsDown).toMatchObject({
      status: 503,
      requestId: logged,
      instance: `urn:typedintl:%40acme%2Fcodegen-api:request:${logged}`,
    });
    expect(logged).toMatch(/^req_/u);
  }, 180_000);
});
