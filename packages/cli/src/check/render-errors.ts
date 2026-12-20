import { createIntl, simpleSyntax, type SyntaxAdapter } from "@typedintl/core";
import {
  createErrorClient,
  type ErrorClientIssue,
  type ErrorRegistry,
  type RegistryJson,
} from "@typedintl/core/errors";
import { createI18nextSyntax } from "@typedintl/core/syntax/i18next";
import { createICUSyntax } from "@typedintl/core/syntax/icu";
import { isObj } from "@typedintl/shared";
import type { LocaleCatalog } from "../catalog/catalog.js";
import { unflattenMessages } from "../catalog/flatten.js";
import type { SyntaxKind } from "../types.js";
import type { ErrorContract, ErrorRuleContext } from "./error-rules.js";

type Json = Record<string, unknown>;

const SAMPLE_DATETIME = "2026-09-30T16:59:59Z";
const SAMPLE_DATE = "2026-09-30";
const SAMPLE_SECONDS = 90;
const SAMPLE_BYTES = 1_048_576;
const SAMPLE_MINOR = 123_456;
const SAMPLE_INTEGER = 3;
const SAMPLE_NUMBER = 2.5;
const BAD_REQUEST = 400;
const PLACEHOLDER_RE = /\{\s*[A-Za-z_][\w]*\s*\}/u;

/**
 * A sample wire value for one param definition (the wire encodings): integers 3, numbers 2.5,
 * `"sample"`, `true`, the first enum value, two-item lists, RFC 3339 UTC datetimes, `YYYY-MM-DD`
 * dates, 90 seconds, `{ amountMinor: 123456, currency: "USD" }`, 1 MiB, `"USD"`.
 *
 * @param def - Param definition.
 * @param enums - Registry enums.
 * @returns The value.
 */
export function sampleParam(def: unknown, enums: Json): unknown {
  const param = isObj(def) ? def : {};
  switch (param["type"]) {
    case "integer":
      return SAMPLE_INTEGER;
    case "number":
      return SAMPLE_NUMBER;
    case "boolean":
      return true;
    case "enum": {
      const values = enums[String(param["enum"])];
      return Array.isArray(values) ? values[0] : "value";
    }
    case "list":
      return [sampleParam(param["of"], enums), sampleParam(param["of"], enums)];
    case "object":
      return sampleParams(param["fields"], enums);
    case "datetime":
      return SAMPLE_DATETIME;
    case "date":
      return SAMPLE_DATE;
    case "duration_seconds":
      return SAMPLE_SECONDS;
    case "money":
      return { amountMinor: SAMPLE_MINOR, currency: "USD" };
    case "bytes":
      return SAMPLE_BYTES;
    case "currency":
      return "USD";
    default:
      return "sample";
  }
}

/** Sample values for every param of a code (optional ones too). */
export function sampleParams(params: unknown, enums: Json): Json {
  return Object.fromEntries(
    Object.entries(isObj(params) ? params : {}).map(([name, def]) => [
      name,
      sampleParam(def, enums),
    ]),
  );
}

/** The canonical projection as an `ErrorRegistry` (it has every field, defaults filled in). */
function isErrorRegistry(value: RegistryJson): value is RegistryJson & ErrorRegistry {
  return (
    typeof value["name"] === "string" &&
    typeof value["version"] === "string" &&
    Array.isArray(value["surfaces"]) &&
    Array.isArray(value["domains"]) &&
    Array.isArray(value["retired"]) &&
    isObj(value["enums"]) &&
    isObj(value["codes"])
  );
}

function syntaxFor(kind: SyntaxKind): SyntaxAdapter {
  if (kind === "icu") return createICUSyntax();
  return kind === "i18next" ? createI18nextSyntax() : simpleSyntax;
}

/** `<namespace>.` (`""` for the whole catalog). */
const prefixOf = (namespace: string): string => (namespace.length > 0 ? `${namespace}.` : "");

/**
 * The messages the error client can read: those under `<namespace>.` of each namespace (every key
 * when one is `""`), nested for `createIntl`. The rest of the catalog is never rendered, so it is
 * not rebuilt for each locale.
 *
 * @param catalog - One locale's catalog.
 * @param namespaces - The contract's catalog namespace, or its namespaces.
 * @returns The nested messages.
 */
export function errorMessagesOf(
  catalog: LocaleCatalog,
  namespaces: string | readonly string[],
): Json {
  const prefixes = [namespaces].flat().map((namespace) => prefixOf(namespace));
  const flat: Record<string, string> = {};
  for (const [key, leaf] of catalog.leaves) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) flat[key] = leaf.value;
  }
  return unflattenMessages(flat);
}

/** Full key of `path` in the first of `namespaces` that `catalog` has it in. */
function locate(
  catalog: LocaleCatalog,
  namespaces: readonly string[],
  path: string,
): string | undefined {
  return namespaces
    .map((namespace) => prefixOf(namespace) + path)
    .find((key) => catalog.leaves.has(key));
}

/** Why a rendered text is wrong, or `undefined`. */
function badRender(text: string | undefined, key: string, code: string): string | undefined {
  if (text === undefined || text.trim().length === 0) return "rendered an empty message";
  if (text === key || text === code) return `rendered its key ("${text}")`;
  const leftover = PLACEHOLDER_RE.exec(text)?.[0];
  return leftover === undefined ? undefined : `left the placeholder ${leftover} in "${text}"`;
}

/** What `--render-errors` needs from the check run. */
export interface RenderErrorsInput {
  /** Catalogs, locales and the diagnostic sink. */
  readonly ctx: ErrorRuleContext;
  /** The loaded contract. */
  readonly contract: ErrorContract;
  /** Message syntax of the catalogs. */
  readonly syntax: SyntaxKind;
}

interface LocaleRun {
  readonly ctx: ErrorRuleContext;
  readonly contract: ErrorContract;
  readonly registry: ErrorRegistry;
  readonly locale: string;
  readonly catalog: LocaleCatalog;
  readonly syntax: SyntaxKind;
}

/** Why a presented problem's message, title or action rendered wrong; `undefined` when fine. */
function renderProblem(
  shown: {
    readonly message: string;
    readonly title?: string | undefined;
    readonly action?: string | undefined;
  },
  at: {
    readonly catalog: LocaleCatalog;
    readonly namespaces: readonly string[];
    readonly key: string;
    readonly code: string;
  },
): string | undefined {
  const { catalog, namespaces, key, code } = at;
  const keyOf = (part: string): string => locate(catalog, namespaces, `${code}.${part}`) ?? code;
  return (
    badRender(shown.message, key, code) ??
    (shown.title === undefined ? undefined : badRender(shown.title, keyOf("title"), code)) ??
    (shown.action === undefined ? undefined : badRender(shown.action, keyOf("action"), code))
  );
}

function renderLocale(run: LocaleRun): void {
  const { ctx, contract, registry, locale, catalog } = run;
  const { namespaces } = contract;
  const intl = createIntl({
    defaultLocale: locale,
    locales: { [locale]: errorMessagesOf(catalog, namespaces) },
    syntax: syntaxFor(run.syntax),
  });
  const issues: ErrorClientIssue[] = [];
  const enums: Json = isObj(registry.enums) ? registry.enums : {};
  // Context params get sample values like code params. The registry is only known at run time, so
  // its type has no context params to check the option against.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
  const context = { context: sampleParams(registry.context, enums) } as unknown as {
    readonly context?: undefined;
  };
  const errors = createErrorClient(registry, {
    intl: { t: intl.t, getLocale: () => locale, has: (key: string) => intl.has(key) },
    namespace: namespaces,
    timeZone: "UTC",
    ...context,
    onIssue: (issue) => {
      issues.push(issue);
    },
  });
  for (const [code, def] of Object.entries(registry.codes)) {
    const key = locate(catalog, namespaces, `${code}.message`);
    const leaf = key === undefined ? undefined : catalog.leaves.get(key);
    if (key === undefined || leaf === undefined) continue;
    const at = { locale, key, file: leaf.file, line: leaf.line, column: leaf.column };
    const fail = (why: string): void => {
      ctx.emit("error-render-failed", "error", { ...at, message: `"${key}" (${locale}) ${why}.` });
    };
    issues.length = 0;
    try {
      const problem = errors.from({
        type: "about:blank",
        status: def.status ?? BAD_REQUEST,
        title: def.title ?? code,
        code,
        params: sampleParams(def.params, enums),
      });
      if (problem.kind !== "known") {
        const invalid = issues.flatMap((issue) =>
          issue.kind === "invalid-params" ? issue.invalid : [],
        );
        fail(
          `could not be rendered: sample params were rejected (${invalid.join(", ") || problem.kind})`,
        );
        continue;
      }
      const why = renderProblem(errors.present(problem), { catalog, namespaces, key, code });
      if (why !== undefined) fail(why);
    } catch (error) {
      fail(`threw while rendering: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * `typedintl check --render-errors`: render every registry code that has a message in each locale
 * through the real runtime (`createIntl` with the project's catalogs and syntax, then
 * `createErrorClient(...).present()`), with sample params synthesized from each param's type.
 * Reports `error-render-failed` for messages (and their titles and actions) that throw, render
 * empty, keep a `{placeholder}`, or echo their key.
 *
 * @param input - Check context, contract and catalog syntax.
 */
export function renderErrorMessages(input: RenderErrorsInput): void {
  const { ctx, contract } = input;
  const registry = contract.registry;
  if (!isErrorRegistry(registry)) return;
  for (const locale of ctx.locales) {
    const catalog = ctx.catalogs.get(locale);
    if (catalog !== undefined) {
      renderLocale({ ctx, contract, registry, locale, catalog, syntax: input.syntax });
    }
  }
}
