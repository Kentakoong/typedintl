import { parseArgs } from "node:util";
import { checkProject } from "./checker.js";
import { loadCliConfig, type CliConfigInput } from "./config.js";
import { formatDiagnostics } from "./formatters.js";
import { migrateCatalogs, type MigrateSource, type MigrateTarget } from "./migrate.js";
import { createDiskSourceProvider } from "./source-provider.js";
import { exportCatalog, importCatalog, type TmsFormat } from "./tms.js";
import type { DiagnosticFormat, SourceProvider } from "./types.js";

export const TYPEDINTL_CLI_VERSION = "0.0.0" as const;

export interface CliIo {
  readonly stdout: (msg: string) => void;
  readonly stderr: (msg: string) => void;
  readonly createProvider?: ((cwd?: string) => SourceProvider) | undefined;
}

const HELP_TEXT = `typedintl v${TYPEDINTL_CLI_VERSION}

Usage:
  typedintl check [options]
  typedintl migrate --from <i18next|next-intl|json> [--to <icu|ts>] [options]
  typedintl export --format <json|po|xliff> --in <file> [--locale <loc>] [--out <file>]
  typedintl import --format <json|po|xliff> --in <file> [--out <file>] [--flat]

Global options:
  -v, --version   Print CLI version
  -h, --help      Print help
`;

function isDiagnosticFormat(v: string | undefined): v is DiagnosticFormat {
  return v === "pretty" || v === "json" || v === "github" || v === "sarif";
}

function isMigrateSource(v: string | undefined): v is MigrateSource {
  return v === "i18next" || v === "next-intl" || v === "json";
}

function isMigrateTarget(v: string | undefined): v is MigrateTarget {
  return v === "icu" || v === "ts";
}

function isTmsFormat(v: string | undefined): v is TmsFormat {
  return v === "json" || v === "po" || v === "xliff";
}

/** Execute the `@typedintl/cli` command dispatcher and return an exit code. */
export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (m) => console.log(m),
    stderr: (m) => console.error(m),
  },
): Promise<number> {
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
    io.stdout(HELP_TEXT);
    return 0;
  }

  const getProvider = io.createProvider ?? ((cwd?: string) => createDiskSourceProvider(cwd));

  try {
    if (command === "check") {
      const { values } = parseArgs({
        args: [...rest],
        options: {
          format: { type: "string", short: "f", default: "pretty" },
          config: { type: "string", short: "c" },
          cwd: { type: "string" },
          "default-locale": { type: "string" },
          "fail-on-warnings": { type: "boolean", default: false },
          "no-workers": { type: "boolean", default: false },
        },
        allowPositionals: true,
      });

      const format = values.format;
      if (!isDiagnosticFormat(format)) {
        io.stderr(`Invalid format "${format}". Expected: pretty | json | github | sarif.`);
        return 2;
      }

      const sources = getProvider(values.cwd);
      const loaded = await loadCliConfig(sources, values.config);
      const merged: CliConfigInput = {
        ...loaded,
        ...(values["default-locale"] ? { defaultLocale: values["default-locale"] } : {}),
        ...(values["fail-on-warnings"] ? { failOnWarnings: true } : {}),
        ...(values["no-workers"] ? { workers: false } : {}),
      };

      const result = await checkProject(sources, merged);
      const rendered = formatDiagnostics(result, format);
      if (rendered) io.stdout(rendered);
      return result.passed ? 0 : 1;
    }

    if (command === "migrate") {
      const { values } = parseArgs({
        args: [...rest],
        options: {
          from: { type: "string" },
          to: { type: "string" },
          in: { type: "string" },
          out: { type: "string" },
          cwd: { type: "string" },
          "default-locale": { type: "string", default: "en" },
          "dry-run": { type: "boolean", default: false },
        },
        allowPositionals: true,
      });

      if (!isMigrateSource(values.from)) {
        io.stderr('Missing or invalid --from. Expected: "i18next" | "next-intl" | "json".');
        return 2;
      }
      if (values.to !== undefined && !isMigrateTarget(values.to)) {
        io.stderr('Invalid --to. Expected: "icu" | "ts".');
        return 2;
      }

      const sources = getProvider(values.cwd);
      const inputPatterns = values.in
        ? [values.in.endsWith(".json") ? values.in : `${values.in.replace(/\/+$/, "")}/**/*.json`]
        : undefined;

      const result = await migrateCatalogs(
        {
          from: values.from,
          to: values.to,
          defaultLocale: values["default-locale"],
          inputPatterns,
          outDir: values.out,
          dryRun: values["dry-run"],
        },
        sources,
      );

      for (const file of result.files) {
        io.stdout(
          `${values["dry-run"] ? "[dry-run] " : ""}${file.sourcePath} -> ${file.targetPath}`,
        );
      }
      return 0;
    }

    if (command === "export") {
      const { values } = parseArgs({
        args: [...rest],
        options: {
          format: { type: "string", short: "f", default: "po" },
          locale: { type: "string", short: "l", default: "en" },
          "default-locale": { type: "string", default: "en" },
          in: { type: "string" },
          source: { type: "string" },
          out: { type: "string" },
          cwd: { type: "string" },
        },
        allowPositionals: true,
      });

      if (!isTmsFormat(values.format)) {
        io.stderr('Invalid --format. Expected: "json" | "po" | "xliff".');
        return 2;
      }
      if (!values.in) {
        io.stderr("Missing required --in <file> argument.");
        return 2;
      }

      const sources = getProvider(values.cwd);
      const messages = JSON.parse(await sources.readFile(values.in)) as Record<string, unknown>;
      const sourceMessages = values.source
        ? (JSON.parse(await sources.readFile(values.source)) as Record<string, unknown>)
        : undefined;

      const exported = exportCatalog({
        locale: values.locale,
        defaultLocale: values["default-locale"],
        messages,
        sourceMessages,
        format: values.format,
      });

      if (values.out) {
        await sources.writeFile(values.out, exported);
      } else {
        io.stdout(exported);
      }
      return 0;
    }

    if (command === "import") {
      const { values } = parseArgs({
        args: [...rest],
        options: {
          format: { type: "string", short: "f", default: "po" },
          in: { type: "string" },
          out: { type: "string" },
          flat: { type: "boolean", default: false },
          cwd: { type: "string" },
        },
        allowPositionals: true,
      });

      if (!isTmsFormat(values.format)) {
        io.stderr('Invalid --format. Expected: "json" | "po" | "xliff".');
        return 2;
      }
      if (!values.in) {
        io.stderr("Missing required --in <file> argument.");
        return 2;
      }

      const sources = getProvider(values.cwd);
      const content = await sources.readFile(values.in);
      const imported = importCatalog(content, values.format, { unflatten: !values.flat });
      const output = `${JSON.stringify(imported.messages, null, 2)}\n`;

      if (values.out) {
        await sources.writeFile(values.out, output);
      } else {
        io.stdout(output);
      }
      return 0;
    }

    io.stderr(`Unknown command "${command}". Run "typedintl --help" for usage.`);
    return 2;
  } catch (err) {
    io.stderr(err instanceof Error ? err.message : String(err));
    return 2;
  }
}
