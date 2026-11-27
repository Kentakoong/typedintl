import { parseArgs } from "node:util";
import { checkProject } from "./checker.js";
import { compileProject } from "./compile.js";
import { loadCliConfig, type CliConfigInput } from "./config.js";
import { formatDiagnostics } from "./formatters.js";
import { migrateCatalogs, type MigrateSource, type MigrateTarget } from "./migrate.js";
import { createDiskSourceProvider } from "./source-provider.js";
import { exportCatalog, importCatalog, parseJsonObject, type TmsFormat } from "./tms.js";
import type { DiagnosticFormat, SourceProvider } from "./types.js";
import { TYPEDINTL_CLI_VERSION } from "./version.js";

/** Output sinks and file access for {@link runCli}; override them to run the CLI in-process. */
export interface CliIo {
  /** Receives normal output (reports, help, version). */
  readonly stdout: (message: string) => void;
  /** Receives errors and usage problems. */
  readonly stderr: (message: string) => void;
  /** Creates the `SourceProvider` for `--cwd` (defaults to a disk provider). */
  readonly createProvider?: ((cwd?: string) => SourceProvider) | undefined;
}

const HELP_TEXT = `typedintl v${TYPEDINTL_CLI_VERSION}

Usage:
  typedintl check [options]
  typedintl compile [--out <file>] [--check] [options]
  typedintl migrate --from <i18next|next-intl|json> [--to <icu|ts>] [options]
  typedintl export --format <json|po|xliff> --in <file> [--locale <loc>] [--out <file>]
  typedintl import --format <json|po|xliff> --in <file> [--out <file>] [--flat]

Global options:
  -v, --version   Print CLI version
  -h, --help      Print help
`;

const CHECK_HELP = `Usage: typedintl check [options]

Validate catalogs and source code (missing/unused keys, ICU syntax, parity, hardcoded text).

Options:
  -c, --config <file>       Config file (default: typedintl.config.json or .typedintlrc.json)
  -f, --format <format>     Output format: pretty | json | github | sarif (default: pretty)
      --cwd <dir>           Project root (default: current directory)
      --default-locale <l>  Override the default locale from config
      --fail-on-warnings    Exit 1 when warnings are reported
      --no-workers          Scan files on the main thread
      --allow-empty         Do not fail when no source files match the include patterns
      --verbose             Print debug lines (worker pool, fallbacks) to stderr
  -h, --help                Print this help

Example:
  typedintl check --format github --fail-on-warnings
`;

const COMPILE_HELP = `Usage: typedintl compile [options]

Precompile ICU messages for typedintl/syntax/icu/runtime (keeps the ICU parser out of bundles).

Options:
  -c, --config <file>       Config file (default: typedintl.config.json or .typedintlrc.json)
  -o, --out <file>          Output module: .ts | .mts | .cts | .js | .mjs (default: config
                            "compileOut", else src/i18n/icu.compiled.ts)
      --check               Do not write; exit 1 when the output is missing or stale (for CI)
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl compile --out src/i18n/icu.compiled.ts
  typedintl compile --check
`;

const MIGRATE_HELP = `Usage: typedintl migrate --from <i18next|next-intl|json> [options]

Convert catalogs to ICU message syntax (and optionally TypeScript modules).

Options:
      --from <source>       Source format: i18next | next-intl | json (required)
      --to <target>         Output: icu | ts
      --in <path>           Input .json file or directory (default: catalog discovery)
      --out <dir>           Output directory (default: rewrite in place)
      --default-locale <l>  Default locale (default: config defaultLocale, else en)
      --dry-run             Print planned changes without writing files
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl migrate --from i18next --to icu --in locales --dry-run
`;

const EXPORT_HELP = `Usage: typedintl export --in <file> [options]

Export a JSON catalog for translation management systems.

Options:
      --in <file>           Catalog JSON file to export (required)
  -f, --format <format>     json | po | xliff (default: po)
  -l, --locale <locale>     Locale of the catalog (default: config defaultLocale, else en)
      --default-locale <l>  Source locale for XLIFF (default: config defaultLocale, else en)
      --source <file>       Source-language catalog JSON for reference strings
      --out <file>          Write to a file instead of stdout
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl export --format po --locale fr --in locales/fr.json --out fr.po
`;

const IMPORT_HELP = `Usage: typedintl import --in <file> [options]

Import a translated PO/XLIFF/JSON file back into a JSON catalog.

Options:
      --in <file>           File to import (required)
  -f, --format <format>     json | po | xliff (default: po)
      --out <file>          Write to a file instead of stdout
      --flat                Keep dotted keys instead of unflattening to nested objects
      --cwd <dir>           Project root (default: current directory)
  -h, --help                Print this help

Example:
  typedintl import --format po --in fr.po --out locales/fr.json
`;

const COMMAND_HELP: Readonly<Record<string, string>> = {
  check: CHECK_HELP,
  compile: COMPILE_HELP,
  migrate: MIGRATE_HELP,
  export: EXPORT_HELP,
  import: IMPORT_HELP,
};

const ERROR_PREFIX = "[typedintl]";
const UNKNOWN_OPTION_RE = /Unknown option '([^']+)'/u;
const MISSING_VALUE_RE = /Option '([^']+)' argument missing/u;

const TRAILING_SLASHES_RE = /\/+$/u;

function isDiagnosticFormat(value: string | undefined): value is DiagnosticFormat {
  return value === "pretty" || value === "json" || value === "github" || value === "sarif";
}

function isMigrateSource(value: string | undefined): value is MigrateSource {
  return value === "i18next" || value === "next-intl" || value === "json";
}

function isMigrateTarget(value: string | undefined): value is MigrateTarget {
  return value === "icu" || value === "ts";
}

function isTmsFormat(value: string | undefined): value is TmsFormat {
  return value === "json" || value === "po" || value === "xliff";
}

/** Turn raw `parseArgs` failures into a short, actionable message. */
function friendlyArgsError(command: string, err: Error): string {
  const unknown = UNKNOWN_OPTION_RE.exec(err.message)?.[1];
  if (unknown !== undefined) {
    return `Unknown option "${unknown}" for "${command}". Run "typedintl ${command} --help".`;
  }
  const missing = MISSING_VALUE_RE.exec(err.message)?.[1];
  if (missing !== undefined) {
    return `Option "${missing}" for "${command}" requires a value. Run "typedintl ${command} --help".`;
  }
  return `${err.message} Run "typedintl ${command} --help".`;
}

class ArgsError extends Error {}

function withArgsErrors<Parsed>(command: string, parse: () => Parsed): Parsed {
  try {
    return parse();
  } catch (error) {
    throw error instanceof Error && error.message.includes("'")
      ? new ArgsError(friendlyArgsError(command, error))
      : error;
  }
}

const DEFAULT_IO: CliIo = {
  stdout: (message) => {
    console.log(message);
  },
  stderr: (message) => {
    console.error(message);
  },
};

interface CommandContext {
  readonly args: readonly string[];
  readonly io: CliIo;
  readonly getProvider: (cwd?: string) => SourceProvider;
  readonly fail: (message: string) => number;
}

async function runCheck(ctx: CommandContext): Promise<number> {
  const { values } = withArgsErrors("check", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        format: { type: "string", short: "f", default: "pretty" },
        config: { type: "string", short: "c" },
        cwd: { type: "string" },
        "default-locale": { type: "string" },
        "fail-on-warnings": { type: "boolean", default: false },
        "no-workers": { type: "boolean", default: false },
        "allow-empty": { type: "boolean", default: false },
        verbose: { type: "boolean", default: false },
      },
      allowPositionals: true,
    }),
  );

  const format = values.format;
  if (!isDiagnosticFormat(format)) {
    return ctx.fail(`Invalid format "${format ?? ""}". Expected: pretty | json | github | sarif.`);
  }

  const sources = ctx.getProvider(values.cwd);
  const loaded = await loadCliConfig(sources, values.config);
  const merged: CliConfigInput = {
    ...loaded,
    ...(values["default-locale"] === undefined ? {} : { defaultLocale: values["default-locale"] }),
    ...(values["fail-on-warnings"] ? { failOnWarnings: true } : {}),
    ...(values["no-workers"] ? { workers: false } : {}),
    ...(values["allow-empty"] ? { rules: { ...loaded.rules, "no-files": "off" } } : {}),
  };

  const onDebug = values.verbose
    ? (message: string): void => {
        ctx.io.stderr(`${ERROR_PREFIX} debug: ${message}`);
      }
    : undefined;
  const result = await checkProject(sources, merged, { onDebug });
  // SARIF needs a location for every result; project-level findings point at the config file.
  const configFile =
    values.config ?? (await sources.listFiles(["typedintl.config.json", ".typedintlrc.json"]))[0];
  const rendered = formatDiagnostics(result, format, {
    fallbackFile: configFile ?? "package.json",
  });
  if (rendered.length > 0) ctx.io.stdout(rendered);
  const matchedNoFiles = result.stats.filesScanned === 0 && !values["allow-empty"];
  return result.passed && !matchedNoFiles ? 0 : 1;
}

async function runCompile(ctx: CommandContext): Promise<number> {
  const { values } = withArgsErrors("compile", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        config: { type: "string", short: "c" },
        out: { type: "string", short: "o" },
        cwd: { type: "string" },
        check: { type: "boolean", default: false },
      },
      allowPositionals: true,
    }),
  );

  const sources = ctx.getProvider(values.cwd);
  const config = await loadCliConfig(sources, values.config);
  const result = await compileProject(sources, config, { out: values.out, check: values.check });
  for (const err of result.invalidCatalogs) {
    const at = err.line === undefined ? err.file : `${err.file}:${err.line}:${err.column ?? 1}`;
    ctx.io.stderr(`${ERROR_PREFIX} ${at} Cannot parse catalog: ${err.message}`);
  }
  for (const err of result.errors) {
    ctx.io.stderr(
      `${ERROR_PREFIX} ${err.file}:${err.line}:${err.column} Invalid ICU syntax in "${err.key}" (${err.locale}): ${err.message}`,
    );
  }
  if (result.errors.length > 0 || result.invalidCatalogs.length > 0) return 1;
  const paths = result.files.map((file) => file.path).join(", ");
  const usedVersion = `typedintl ${result.typedintlVersion}, IR v${result.irVersion}`;
  if (!values.check) {
    ctx.io.stdout(`Compiled ${result.messages} ICU messages -> ${paths} (${usedVersion})`);
    return 0;
  }
  if (result.missing.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} Compiled ICU messages are missing: ${result.missing.join(", ")}. Run "typedintl compile".`,
    );
  }
  if (result.stale.length > 0) {
    ctx.io.stderr(
      `${ERROR_PREFIX} Compiled ICU messages are stale: ${result.stale.join(", ")}. Run "typedintl compile" (${usedVersion}).`,
    );
  }
  if (result.missing.length > 0 || result.stale.length > 0) return 1;
  ctx.io.stdout(`Compiled ICU messages are up to date (${paths}; ${usedVersion}).`);
  return 0;
}

async function runMigrate(ctx: CommandContext): Promise<number> {
  const { values } = withArgsErrors("migrate", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        from: { type: "string" },
        to: { type: "string" },
        in: { type: "string" },
        out: { type: "string" },
        cwd: { type: "string" },
        "default-locale": { type: "string" },
        "dry-run": { type: "boolean", default: false },
      },
      allowPositionals: true,
    }),
  );

  if (!isMigrateSource(values.from)) {
    return ctx.fail('Missing or invalid --from. Expected: "i18next" | "next-intl" | "json".');
  }
  if (values.to !== undefined && !isMigrateTarget(values.to)) {
    return ctx.fail('Invalid --to. Expected: "icu" | "ts".');
  }

  const sources = ctx.getProvider(values.cwd);
  const defaultLocale = values["default-locale"] ?? (await loadCliConfig(sources)).defaultLocale;
  const inputPath = values.in;
  const inputPatterns =
    inputPath !== undefined && inputPath.length > 0
      ? [
          inputPath.endsWith(".json")
            ? inputPath
            : `${inputPath.replace(TRAILING_SLASHES_RE, "")}/**/*.json`,
        ]
      : undefined;

  const result = await migrateCatalogs(
    {
      from: values.from,
      to: values.to,
      defaultLocale,
      inputPatterns,
      outDir: values.out,
      dryRun: values["dry-run"],
    },
    sources,
  );

  for (const file of result.files) {
    ctx.io.stdout(
      `${values["dry-run"] ? "[dry-run] " : ""}${file.sourcePath} -> ${file.targetPath}`,
    );
  }
  for (const warning of result.warnings) ctx.io.stderr(`${ERROR_PREFIX} warning: ${warning}`);
  return 0;
}

/** Write `content` to `out` when given, otherwise to stdout. */
async function emitOutput(
  ctx: CommandContext,
  sources: SourceProvider,
  out: string | undefined,
  content: string,
): Promise<void> {
  if (out !== undefined && out.length > 0) {
    await sources.writeFile(out, content);
  } else {
    ctx.io.stdout(content);
  }
}

async function runExport(ctx: CommandContext): Promise<number> {
  const { values } = withArgsErrors("export", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        format: { type: "string", short: "f", default: "po" },
        locale: { type: "string", short: "l" },
        "default-locale": { type: "string" },
        in: { type: "string" },
        source: { type: "string" },
        out: { type: "string" },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );

  if (!isTmsFormat(values.format)) {
    return ctx.fail('Invalid --format. Expected: "json" | "po" | "xliff".');
  }
  if (values.in === undefined || values.in.length === 0) {
    return ctx.fail("Missing required --in <file> argument.");
  }

  const sources = ctx.getProvider(values.cwd);
  const defaultLocale = values["default-locale"] ?? (await loadCliConfig(sources)).defaultLocale;
  const messages = parseJsonObject(await sources.readFile(values.in), values.in);
  const sourceMessages =
    values.source !== undefined && values.source.length > 0
      ? parseJsonObject(await sources.readFile(values.source), values.source)
      : undefined;

  const exported = exportCatalog({
    locale: values.locale ?? defaultLocale,
    defaultLocale,
    messages,
    sourceMessages,
    format: values.format,
  });
  await emitOutput(ctx, sources, values.out, exported);
  return 0;
}

async function runImport(ctx: CommandContext): Promise<number> {
  const { values } = withArgsErrors("import", () =>
    parseArgs({
      args: [...ctx.args],
      options: {
        format: { type: "string", short: "f", default: "po" },
        in: { type: "string" },
        out: { type: "string" },
        flat: { type: "boolean", default: false },
        cwd: { type: "string" },
      },
      allowPositionals: true,
    }),
  );

  if (!isTmsFormat(values.format)) {
    return ctx.fail('Invalid --format. Expected: "json" | "po" | "xliff".');
  }
  if (values.in === undefined || values.in.length === 0) {
    return ctx.fail("Missing required --in <file> argument.");
  }

  const sources = ctx.getProvider(values.cwd);
  const content = await sources.readFile(values.in);
  const imported = importCatalog(content, values.format, { unflatten: !values.flat });
  await emitOutput(ctx, sources, values.out, `${JSON.stringify(imported.messages, null, 2)}\n`);
  return 0;
}

const COMMAND_RUNNERS: Readonly<Record<string, (ctx: CommandContext) => Promise<number>>> = {
  check: runCheck,
  compile: runCompile,
  migrate: runMigrate,
  export: runExport,
  import: runImport,
};

/**
 * Run a `typedintl` CLI command (`check`, `compile`, `migrate`, `export`, `import`) in-process.
 *
 * @param argv - Arguments after the binary name, e.g. `["check", "--format", "json"]`.
 * @param io - Output sinks and provider factory; defaults to `process.stdout` / `stderr` and disk.
 * @returns The process exit code: `0` on success, `1` when `check` or `compile` reports problems,
 * `2` on usage errors (unknown command or flag, bad value) and runtime errors (unreadable or
 * invalid file).
 * @example
 * ```ts
 * const lines: string[] = [];
 * const code = await runCli(["check", "--format", "json"], {
 *   stdout: (message) => lines.push(message),
 *   stderr: (message) => lines.push(message),
 *   createProvider: () => createMemorySourceProvider({ "locales/en.json": "{}" }),
 * });
 * ```
 */
export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  if (argv.includes("--version") || argv.includes("-v")) {
    io.stdout(TYPEDINTL_CLI_VERSION);
    return 0;
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    io.stdout(HELP_TEXT);
    return 0;
  }

  const [command, ...rest] = argv;
  if (rest.includes("--help") || rest.includes("-h")) {
    io.stdout(COMMAND_HELP[String(command)] ?? HELP_TEXT);
    return 0;
  }

  const fail = (message: string): number => {
    io.stderr(
      message
        .split("\n")
        .map((line) => `${ERROR_PREFIX} ${line}`)
        .join("\n"),
    );
    return 2;
  };
  const onWarning = (message: string): void => {
    io.stderr(`${ERROR_PREFIX} warning: ${message}`);
  };
  const getProvider =
    io.createProvider ?? ((cwd?: string) => createDiskSourceProvider(cwd, { onWarning }));
  const runner = Object.hasOwn(COMMAND_RUNNERS, String(command))
    ? COMMAND_RUNNERS[String(command)]
    : undefined;

  try {
    if (!runner) {
      return fail(`Unknown command "${String(command)}". Run "typedintl --help" for usage.`);
    }
    return await runner({ args: rest, io, getProvider, fail });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}
