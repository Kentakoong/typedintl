import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isArr, isObj, str } from "@typedintl/shared";
import { build } from "esbuild";

/**
 * A process to spawn without a shell. Package-manager shims (`pnpm.cmd`, `node_modules/.bin/*`)
 * differ per platform and installer, so nothing here goes through them: pnpm runs from its own
 * entry point and installed CLIs run as `node <bin file>`.
 */
interface Invocation {
  readonly file: string;
  readonly args: readonly string[];
}

/** Runs an invocation synchronously and returns its stdout; throws on a non-zero exit. */
function run(invocation: Invocation, args: readonly string[], cwd: string): string {
  return execFileSync(invocation.file, [...invocation.args, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const NODE: Invocation = { file: process.execPath, args: [] };

/**
 * A `file:` dependency spec with forward slashes: pnpm accepts them on every platform, and they
 * avoid Windows backslashes being read as escape sequences in YAML or JSON.
 */
function fileSpec(tarballPath: string): string {
  return `file:${tarballPath.replaceAll("\\", "/")}`;
}

/**
 * pnpm sets `npm_execpath` for scripts it runs: a JS entry (run it with node) or, for the
 * standalone build, the pnpm executable itself.
 */
function resolvePnpm(): Invocation {
  const execPath = process.env["npm_execpath"] ?? "";
  if (!/pnpm/iu.test(execPath)) {
    throw new Error("[typedintl] pack-smoke: run this script through pnpm (pnpm pack:smoke)");
  }
  return /\.[cm]?js$/iu.test(execPath)
    ? { file: process.execPath, args: [execPath] }
    : { file: execPath, args: [] };
}

const PNPM = resolvePnpm();

/** `node <bin file>` for an installed package's binary, read from its package.json `bin`. */
function installedBin(appDir: string, packageName: string, binName: string): Invocation {
  const packageDir = join(appDir, "node_modules", packageName);
  const manifest: unknown = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const bin = isObj(manifest) ? manifest["bin"] : undefined;
  let binPath: string | undefined;
  if (typeof bin === "string") binPath = bin;
  else if (isObj(bin)) binPath = str(bin[binName]);
  if (binPath === undefined) {
    throw new Error(`[typedintl] pack-smoke: ${packageName} has no "${binName}" bin`);
  }
  return { file: process.execPath, args: [join(packageDir, binPath)] };
}

/** Packs a workspace package into `destDir` and returns the tarball path. */
function packWorkspace(packageDir: string, destDir: string): string {
  const raw = run(PNPM, ["pack", "--pack-destination", destDir, "--json"], packageDir).trim();
  const parsed: unknown = JSON.parse(raw);
  const entry = isArr(parsed) ? parsed[0] : parsed;
  const filename = isObj(entry) ? str(entry["filename"]) : undefined;
  if (filename === undefined || filename.length === 0) {
    throw new Error(
      `[typedintl] pack-smoke: Failed to read packed filename from ${packageDir}: ${raw}`,
    );
  }
  return filename;
}

/** Reads the `version` field of a package.json, or `""` when absent. */
function readVersion(packageJsonPath: string): string {
  const manifest: unknown = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  return (isObj(manifest) ? str(manifest["version"]) : undefined) ?? "";
}

/** Strings that must not appear in client bundles: server-only or removed dependencies. */
// `zod/` (package subpaths) rather than bare `zod`: the forms mappers legitimately contain the
// string literal "zod" as an issue-kind tag, which is not a dependency leak.
const CLIENT_FORBIDDEN = ["async_hooks", "zod/", "cookie", "icu-messageformat-parser"];

/** The ICU parser packages: only `typedintl/syntax/icu` may bundle them. */
const ICU_PARSER_INPUTS = ["@formatjs/icu-messageformat-parser", "@formatjs/icu-skeleton-parser"];

interface PackedTarballs {
  readonly typedintlTarball: string;
  readonly cliTarball: string;
  readonly typedintlVersion: string;
  readonly cliVersion: string;
}

/** Step 0: packs `typedintl` and the CLI exactly as they would be published. */
function packTarballs(root: string, tarballDir: string): PackedTarballs {
  const typedintlVersion = readVersion(resolve(root, "packages/typedintl/package.json"));
  if (typedintlVersion.length === 0) {
    throw new Error("[typedintl] pack-smoke: Missing version in packages/typedintl/package.json");
  }
  return {
    typedintlTarball: packWorkspace(resolve(root, "packages/typedintl"), tarballDir),
    cliTarball: packWorkspace(resolve(root, "packages/cli"), tarballDir),
    typedintlVersion,
    cliVersion: readVersion(resolve(root, "packages/cli/package.json")),
  };
}

/** Creates a throwaway consumer project that installs the packed tarballs. */
function installFixture(appDir: string, tarballs: PackedTarballs): void {
  writeFileSync(
    join(appDir, "package.json"),
    JSON.stringify(
      {
        name: "typedintl-pack-smoke-consumer",
        private: true,
        type: "module",
        dependencies: { typedintl: fileSpec(tarballs.typedintlTarball) },
        devDependencies: { "@typedintl/cli": fileSpec(tarballs.cliTarball) },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(appDir, "pnpm-workspace.yaml"),
    `overrides:\n  typedintl: ${JSON.stringify(fileSpec(tarballs.typedintlTarball))}\n`,
  );
  run(PNPM, ["install", "--no-lockfile"], appDir);
}

/** Check 1: every zero-peer-dep subpath import executes in plain Node (no React/Next/Zod installed). */
function checkNodeImports(appDir: string, typedintlVersion: string): void {
  run(
    NODE,
    [
      "--input-type=module",
      "-e",
      [
        `import { createIntl, TYPEDINTL_VERSION } from "typedintl";`,
        `import { createIntlFormatters } from "typedintl/intl";`,
        `import { detectLocale, runWithLocale } from "typedintl/server";`,
        `import { defineLocalizedRoutes, getLocaleInfo } from "typedintl/seo";`,
        `import { createICUSyntax, icuSyntax, parseICU, ICU_COMPILED_VERSION } from "typedintl/syntax/icu";`,
        `import { createICURuntimeSyntax, registerCompiled } from "typedintl/syntax/icu/runtime";`,
        `import * as icuPrecompiled from "typedintl/syntax/icu/precompiled";`,
        `import { ICU_PACKED_VERSION, packCompiled } from "typedintl/syntax/icu/build";`,
        `import { i18nextSyntax } from "typedintl/syntax/i18next";`,
        `import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";`,
        `import { formatError, applyApiErrors } from "typedintl/forms";`,
        `import { defineI18n, glob } from "typedintl";`,
        `import { defineConfig } from "typedintl/config";`,
        `import { i18nMiddleware, problemHandler } from "typedintl/server/hono";`,
        `import { localeMiddleware } from "typedintl/providers/tanstack-start";`,
        `import { bindErrors, createErrorClient, createProblems, defineErrors, p } from "typedintl/errors";`,
        `if (TYPEDINTL_VERSION !== ${JSON.stringify(typedintlVersion)}) throw new Error("version mismatch");`,
        `const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi {name}" } } });`,
        `if (intl.t("hi", { name: "Smoke" }) !== "Hi Smoke") throw new Error("core failed");`,
        `if (typeof createIntlFormatters !== "function" || typeof detectLocale !== "function" || typeof runWithLocale !== "function") throw new Error("exports missing");`,
        `if (typeof defineLocalizedRoutes !== "function" || getLocaleInfo("ar").dir !== "rtl") throw new Error("seo failed");`,
        `if (typeof createICUSyntax !== "function" || typeof icuSyntax !== "object" || typeof parseICU !== "function" || typeof i18nextSyntax !== "function") throw new Error("syntax failed");`,
        `const rt = createICURuntimeSyntax({ compiled: { version: ICU_COMPILED_VERSION, messages: { "Hi {name}": parseICU("Hi {name}").ir } } });`,
        `if (rt.format("Hi {name}", { name: "Rt" }, "en") !== "Hi Rt") throw new Error("icu runtime failed");`,
        `registerCompiled({ "Hey {name}": parseICU("Hey {name}").ir }, ICU_COMPILED_VERSION);`,
        `if (icuPrecompiled.icuSyntax.format("Hey {name}", { name: "Pre" }, "en") !== "Hey Pre") throw new Error("icu precompiled failed");`,
        `const packed = packCompiled(["Yo {name}"]);`,
        `if (packed.version !== ICU_PACKED_VERSION) throw new Error("icu packed version mismatch");`,
        `registerCompiled(JSON.parse(packed.source), packed.version);`,
        `if (icuPrecompiled.icuSyntax.format("Yo {name}", { name: "Pk" }, "en") !== "Yo Pk") throw new Error("icu packed failed");`,
        `const refCatalog = { greet: "Ref {name}" };`,
        `const withRef = packCompiled([{ template: refCatalog.greet, ref: "refCatalog.greet", ir: parseICU(refCatalog.greet).ir }]);`,
        `registerCompiled(new Function("refCatalog", "return " + withRef.source)(refCatalog), withRef.version);`,
        `if (icuPrecompiled.icuSyntax.format("Ref {name}", { name: "Pk" }, "en") !== "Ref Pk") throw new Error("icu packed ref failed");`,
        `if (Object.keys(icuPrecompiled).sort().join() !== Object.keys(await import("typedintl/syntax/icu")).sort().join()) throw new Error("icu precompiled exports differ");`,
        `if (typeof createErrorResolver !== "function" || typeof structuredCodeAdapter !== "object") throw new Error("errors failed");`,
        `if (typeof formatError !== "function" || typeof applyApiErrors !== "function") throw new Error("forms failed");`,
        `const config = defineConfig({ locales: ["en", "de"] });`,
        `const reg = defineErrors({ name: "smoke", version: "1.0.0", domains: ["cart"], codes: { "cart.limit": { status: 409, params: { max: p.integer() } } } });`,
        `const errors = { cart: { limit: { message: "Max {max}" } }, generic: { client: "c", server: "s", network: "n" }, support: "ID {id}" };`,
        `const i18n = defineI18n({ config, messages: { hi: "Hi {name}", errors }, load: { de: { hi: "Hallo {name}", errors } }, errors: bindErrors(reg) });`,
        `if (i18n.forLocale("de").t("hi", { name: "Smoke" }) !== "Hallo Smoke") throw new Error("defineI18n failed");`,
        `const problems = createProblems(reg, { localize: i18n });`,
        `const body = problems.toBody(problems.problem("cart.limit", { max: 3 }), { locale: "de" }).body;`,
        `if (i18n.errors.message(i18n.errors.from(body)) !== "Max 3" || body.detail !== "Max 3") throw new Error("errors binding failed");`,
        `if (typeof glob !== "function" || typeof createErrorClient !== "function") throw new Error("exports missing");`,
        `if (typeof i18nMiddleware(i18n) !== "function" || typeof problemHandler(problems) !== "function" || typeof localeMiddleware(i18n) !== "object") throw new Error("presets failed");`,
      ].join("\n"),
    ],
    appDir,
  );
}

/** One bundle built from the installed packages, and what it must not contain. */
interface BundleCheck {
  readonly label: string;
  readonly code: string;
  readonly forbid: readonly string[];
  readonly conditions?: readonly string[];
  /** Module paths that must not be bundled. */
  readonly forbidInputs?: readonly string[];
}

const BUNDLE_CHECKS: readonly BundleCheck[] = [
  {
    label: "client:typedintl",
    code: `export { createIntl } from "typedintl";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:typedintl-barrel",
    code: `export * from "typedintl";`,
    // `defineI18n({ persist: "cookie" })` writes `document.cookie` by design.
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    // `defineI18n` only bundles the simple syntax: ICU is opt-in through `typedintl/syntax/icu`.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:react",
    code: `export { IntlProvider, useTranslations } from "typedintl/providers/react";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:react-defineI18n",
    code: `export { defineI18n } from "typedintl/providers/react";`,
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "server:next-proxy",
    code: `export { createProxy } from "typedintl/next";`,
    forbid: ["icu-messageformat-parser"],
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:next-default",
    code: `export { createNextIntl } from "typedintl/providers/next";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "rsc:next-react-server",
    code: `export { createNextIntl } from "typedintl/providers/next";`,
    conditions: ["react-server"],
    // The RSC bundle runs on the server, so it may use `cookie` and `AsyncLocalStorage`.
    forbid: CLIENT_FORBIDDEN.filter(
      (forbidden) => forbidden !== "cookie" && forbidden !== "async_hooks",
    ),
  },
  {
    label: "client:icu-runtime",
    code: `export { createICURuntimeSyntax } from "typedintl/syntax/icu/runtime";`,
    forbid: CLIENT_FORBIDDEN,
    // The point of the runtime entry: no ICU message/skeleton parser in the bundle.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:icu-precompiled",
    code: `export * from "typedintl/syntax/icu/precompiled";`,
    forbid: CLIENT_FORBIDDEN,
    // What the build plugins alias `typedintl/syntax/icu` to: same API, no parser.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:forms",
    code: `export { formatError, applyApiErrors } from "typedintl/forms";`,
    forbid: CLIENT_FORBIDDEN,
  },
];

/** Check 2: React, Next client ("default") and Next RSC ("react-server") bundles contain no forbidden strings. */
async function checkBundles(appDir: string): Promise<void> {
  const bundleChecks = BUNDLE_CHECKS;
  const built = await Promise.all(
    bundleChecks.map((check) =>
      build({
        stdin: { contents: check.code, resolveDir: appDir, loader: "js" },
        bundle: true,
        format: "esm",
        minify: true,
        treeShaking: true,
        write: false,
        metafile: true,
        ...(check.conditions === undefined ? {} : { conditions: [...check.conditions] }),
        external: ["react", "react-dom", "next", "next/*", "node:*"],
      }),
    ),
  );

  for (const [index, result] of built.entries()) {
    const check = bundleChecks[index];
    if (!check) continue;
    const text = result.outputFiles?.[0]?.text ?? "";
    const inputs = Object.keys(result.metafile?.inputs ?? {});
    for (const forbidden of check.forbidInputs ?? []) {
      if (inputs.some((input) => input.replaceAll("\\", "/").includes(forbidden))) {
        throw new Error(
          `[typedintl] pack-smoke: Unexpected module '${forbidden}' bundled in '${check.label}'`,
        );
      }
    }
    for (const forbidden of check.forbid) {
      if (text.includes(forbidden)) {
        throw new Error(
          `[typedintl] pack-smoke: Unexpected '${forbidden}' leakage in bundle '${check.label}'`,
        );
      }
    }
  }
}

/** Check 3: the CLI binary reports the right version and `check` runs on a tiny project. */
function checkCli(appDir: string, cliVersion: string): void {
  const cliBin = installedBin(appDir, "@typedintl/cli", "typedintl");
  const reportedVersion = run(cliBin, ["--version"], appDir).trim();
  if (reportedVersion !== cliVersion) {
    throw new Error(
      `[typedintl] pack-smoke: Unexpected CLI version: ${reportedVersion} (expected ${cliVersion})`,
    );
  }

  mkdirSync(join(appDir, "locales"), { recursive: true });
  mkdirSync(join(appDir, "src"), { recursive: true });
  writeFileSync(join(appDir, "locales/en.json"), JSON.stringify({ hello: "Hello" }));
  writeFileSync(join(appDir, "locales/th.json"), JSON.stringify({ hello: "สวัสดี" }));
  writeFileSync(join(appDir, "src/App.tsx"), `export const App = () => <div>{t("hello")}</div>;\n`);
  writeFileSync(
    join(appDir, "typedintl.config.json"),
    JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: ["locales/*.json"],
      include: ["src/**/*.tsx"],
    }),
  );
  run(cliBin, ["check", "--format", "json"], appDir);
  writeFileSync(join(appDir, "locales/en.json"), JSON.stringify({ hello: "Hello {name}" }));
  writeFileSync(join(appDir, "locales/th.json"), JSON.stringify({ hello: "สวัสดี {name}" }));
  run(cliBin, ["compile", "--out", "src/icu.compiled.ts"], appDir);
  run(cliBin, ["compile", "--out", "src/icu.compiled.ts", "--check"], appDir);
}

/** Runs the three smoke checks against an installed fixture. */
async function runChecks(appDir: string, tarballs: PackedTarballs): Promise<void> {
  checkNodeImports(appDir, tarballs.typedintlVersion);
  await checkBundles(appDir);
  checkCli(appDir, tarballs.cliVersion);
}

async function main(): Promise<void> {
  const workDir = mkdtempSync(join(tmpdir(), "typedintl-pack-smoke-"));
  const tarballDir = join(workDir, "tarballs");
  const appDir = join(workDir, "consumer");
  mkdirSync(tarballDir, { recursive: true });
  mkdirSync(appDir, { recursive: true });

  try {
    const tarballs = packTarballs(process.cwd(), tarballDir);
    installFixture(appDir, tarballs);
    await runChecks(appDir, tarballs);
    console.log("pack:smoke PASSED (all subpaths, react-server, zero client leaks, CLI check)");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

await main();
