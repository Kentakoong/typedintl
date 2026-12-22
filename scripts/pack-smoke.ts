import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** The ICU parser packages: only `@typedintl/core/syntax/icu` may bundle them. */
const ICU_PARSER_INPUTS = ["@formatjs/icu-messageformat-parser", "@formatjs/icu-skeleton-parser"];

interface PackedTarballs {
  readonly typedintlTarball: string;
  readonly cliTarball: string;
  readonly typedintlVersion: string;
  readonly cliVersion: string;
}

/** Step 0: packs `@typedintl/core` and the CLI exactly as they would be published. */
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
        dependencies: { "@typedintl/core": fileSpec(tarballs.typedintlTarball) },
        devDependencies: { "@typedintl/cli": fileSpec(tarballs.cliTarball) },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(appDir, "pnpm-workspace.yaml"),
    `overrides:\n  "@typedintl/core": ${JSON.stringify(fileSpec(tarballs.typedintlTarball))}\n`,
  );
  run(PNPM, ["install", "--no-lockfile"], appDir);
}

/** Problems, vendor fields and the header check, on the `lightReg` registry of {@link checkNodeImports}. */
const CONTRACT_CHECKS = [
  `if (createProblems(lightReg).toBody(createProblems(lightReg).problem("cart.limit")).status !== 409) throw new Error("light registry in problems failed");`,
  `if (lightFacts.extensions["x-acme"]?.legacyCode !== 3002) throw new Error("vendor fields failed");`,
  `const skews = [];`,
  `const checkContract = createContractCheck({ registry: lightReg }, (issue) => skews.push(issue.server));`,
  `for (const header of [null, "light@1.0.0", "light@2.0.0", "light@2.0.0"]) checkContract(header);`,
  `if (skews.join() !== "light@2.0.0") throw new Error("contract check failed");`,
];

/** Check 1: every zero-peer-dep subpath import executes in plain Node (no React/Next/Zod installed). */
function checkNodeImports(appDir: string, typedintlVersion: string): void {
  run(
    NODE,
    [
      "--input-type=module",
      "-e",
      [
        `import { createIntl, TYPEDINTL_VERSION } from "@typedintl/core";`,
        `import { createIntlFormatters } from "@typedintl/core/intl";`,
        `import { detectLocale, runWithLocale } from "@typedintl/core/server";`,
        `import { defineLocalizedRoutes, getLocaleInfo } from "@typedintl/core/seo";`,
        `import { createICUSyntax, icuSyntax, parseICU, ICU_COMPILED_VERSION } from "@typedintl/core/syntax/icu";`,
        `import { hasCompiled, registerCompiled } from "@typedintl/core/syntax/icu/runtime";`,
        `import * as icuPrecompiled from "@typedintl/core/syntax/icu/precompiled";`,
        `import { ICU_PACKED_VERSION, packCompiled } from "@typedintl/core/syntax/icu/build";`,
        `import { createI18nextSyntax, i18nextSyntax } from "@typedintl/core/syntax/i18next";`,
        `import { createErrorResolver, structuredCodeAdapter } from "@typedintl/core/errors";`,
        `import { formatError, applyTanStackApiErrors } from "@typedintl/core/forms";`,
        `import { createTranslationMock, resolveTranslationMockPath } from "@typedintl/core/testing";`,
        `import { defineI18n, defineMessages, glob } from "@typedintl/core";`,
        `import { defineConfig } from "@typedintl/core/config";`,
        `import { trustedCatalog } from "@typedintl/core/trust";`,
        `import { i18nMiddleware, problemHandler } from "@typedintl/core/server/hono";`,
        `import { localeMiddleware } from "@typedintl/core/providers/tanstack-start";`,
        `import { createNamespaceSet, defineNamespace, hydrateNamespaces, namespacePreloadLinks, namespaces } from "@typedintl/core/namespace";`,
        `import { namespaceChunks, namespacePreloadLinks as stubLinks } from "@typedintl/core/namespace/chunks";`,
        `import { bindErrors, createContractCheck, createErrorClient, createProblems, defineErrors, p } from "@typedintl/core/errors";`,
        `import { codeFromLegacyNumber, defineErrors as lightDefineErrors, errorFacts, isKnownCode } from "@typedintl/core/errors/registry";`,
        `if (TYPEDINTL_VERSION !== ${JSON.stringify(typedintlVersion)}) throw new Error("version mismatch");`,
        `if (createTranslationMock({ namespace: "auth" })("title") !== "title" || createTranslationMock({ messages: { hi: "Hi { name }" } })("hi", { name: "Ada" }) !== "Hi Ada" || resolveTranslationMockPath("a.b", "a") !== "b") throw new Error("testing mock");`,
        `const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi {name}" } } });`,
        `if (intl.t("hi", { name: "Smoke" }) !== "Hi Smoke") throw new Error("core failed");`,
        `if (typeof createIntlFormatters !== "function" || typeof detectLocale !== "function" || typeof runWithLocale !== "function") throw new Error("exports missing");`,
        `if (typeof defineLocalizedRoutes !== "function" || getLocaleInfo("ar").dir !== "rtl") throw new Error("seo failed");`,
        `if (typeof createICUSyntax !== "function" || typeof icuSyntax !== "object" || typeof parseICU !== "function" || typeof i18nextSyntax !== "object" || typeof createI18nextSyntax !== "function") throw new Error("syntax failed");`,
        `registerCompiled({ "Hey {name}": parseICU("Hey {name}").ir }, ICU_COMPILED_VERSION);`,
        `if (!hasCompiled("Hey {name}")) throw new Error("icu runtime registry failed");`,
        `if (icuPrecompiled.icuSyntax.format("Hey {name}", { name: "Pre" }, "en") !== "Hey Pre") throw new Error("icu precompiled failed");`,
        `const packed = packCompiled(["Yo {name}"]);`,
        `if (packed.version !== ICU_PACKED_VERSION) throw new Error("icu packed version mismatch");`,
        `registerCompiled(JSON.parse(packed.source), packed.version);`,
        `if (icuPrecompiled.icuSyntax.format("Yo {name}", { name: "Pk" }, "en") !== "Yo Pk") throw new Error("icu packed failed");`,
        `const refCatalog = { greet: "Ref {name}" };`,
        `const withRef = packCompiled([{ template: refCatalog.greet, ref: "refCatalog.greet", ir: parseICU(refCatalog.greet).ir }]);`,
        `registerCompiled(new Function("refCatalog", "return " + withRef.source)(refCatalog), withRef.version);`,
        `if (icuPrecompiled.icuSyntax.format("Ref {name}", { name: "Pk" }, "en") !== "Ref Pk") throw new Error("icu packed ref failed");`,
        `if (Object.keys(icuPrecompiled).sort().join() !== Object.keys(await import("@typedintl/core/syntax/icu")).sort().join()) throw new Error("icu precompiled exports differ");`,
        `if (typeof createErrorResolver !== "function" || typeof structuredCodeAdapter !== "object") throw new Error("errors failed");`,
        `if (typeof formatError !== "function" || typeof applyTanStackApiErrors !== "function") throw new Error("forms failed");`,
        `const config = defineConfig({ locales: ["en", "de"] });`,
        `const reg = defineErrors({ name: "smoke", version: "1.0.0", domains: ["cart"], codes: { "cart.limit": { status: 409, params: { max: p.integer() } } } });`,
        `const errors = { cart: { limit: { message: "Max {max}" } }, generic: { client: { message: "c" }, server: { message: "s" }, network: { message: "n" } }, support: "ID {id}" };`,
        `const i18n = defineI18n({ config, messages: { hi: "Hi {name}", errors }, load: { de: { hi: "Hallo {name}", errors } }, errors: bindErrors(reg) });`,
        `if (i18n.forLocale("de").t("hi", { name: "Smoke" }) !== "Hallo Smoke") throw new Error("defineI18n failed");`,
        `const problems = createProblems(reg, { localize: i18n });`,
        `const body = problems.toBody(problems.problem("cart.limit", { max: 3 }), { locale: "de" }).body;`,
        `if (i18n.errors.message(i18n.errors.from(body)) !== "Max 3" || body.detail !== "Max 3") throw new Error("errors binding failed");`,
        `if (typeof glob !== "function" || typeof createErrorClient !== "function") throw new Error("exports missing");`,
        // The light subpath is the same `defineErrors`: a registry from it works in the client and the facts API.
        `if (lightDefineErrors !== defineErrors) throw new Error("light defineErrors differs");`,
        `const lightReg = lightDefineErrors({ name: "light", version: "1.0.0", domains: ["cart"], codes: { "cart.limit": { status: 409, retryable: true, "x-acme": { legacyCode: 3002 } } }, extensions: { "x-code-list": { legacyNumericCodes: { "cart.limit": [3000] } } } });`,
        `const lightFacts = errorFacts(lightReg, "cart.limit");`,
        `if (lightFacts?.status !== 409 || lightFacts.retryable !== true || errorFacts(lightReg, "cart.none") !== undefined || !isKnownCode(lightReg, "network.offline") || codeFromLegacyNumber(lightReg, 3000) !== "cart.limit") throw new Error("light errors failed");`,
        ...CONTRACT_CHECKS,
        // The subpath shares the barrel's registry: a catalog it marks is stored without a scan.
        `const marked = trustedCatalog({ hi: "Hallo" });`,
        `const trustIntl = createIntl({ defaultLocale: "en", locales: { en: {}, de: undefined }, load: () => marked });`,
        `await trustIntl.setLocale("de");`,
        `if (trustIntl.t("hi") !== "Hallo") throw new Error("trust subpath failed");`,
        `if (typeof i18nMiddleware(i18n) !== "function" || typeof problemHandler(problems) !== "function" || typeof localeMiddleware(i18n) !== "object") throw new Error("presets failed");`,
        `const home = defineNamespace("smoke:home", { en: async () => ({ default: defineMessages({ hi: "Hi" }) }), de: async () => ({ default: { hi: "Hallo" } }) });`,
        `const split = defineI18n({ locales: ["en", "de"], load: namespaces() });`,
        `const requested = createNamespaceSet(split);`,
        `await requested.preload("de", [home]);`,
        `await hydrateNamespaces(split, requested.dehydrate());`,
        `if (split.forLocale("de").t.scope(home)("hi") !== "Hallo" || JSON.stringify(requested.dehydrate()) !== '{"de":["smoke:home"]}') throw new Error("namespaces failed");`,
        `if (!requested.isLoaded("de", [home]) || namespaceChunks.files.length !== 0 || stubLinks(requested).length !== 0 || namespacePreloadLinks({ base: "/", files: ["home-de.js"], locales: { de: { "smoke:home": [0] } } }, requested)[0]?.href !== "/home-de.js") throw new Error("namespace preload failed");`,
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
    code: `export { createIntl } from "@typedintl/core";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:typedintl-barrel",
    code: `export * from "@typedintl/core";`,
    // `defineI18n({ persist: "cookie" })` writes `document.cookie` by design.
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    // `defineI18n` only bundles the simple syntax: ICU is opt-in through `@typedintl/core/syntax/icu`.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:react",
    code: `export { IntlProvider, useTranslations } from "@typedintl/core/providers/react";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:react-defineI18n",
    code: `export { defineI18n } from "@typedintl/core/providers/react";`,
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "server:next-proxy",
    code: `export { createProxy } from "@typedintl/core/providers/next/proxy";`,
    forbid: ["icu-messageformat-parser"],
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:next-default",
    code: `export { createNextIntl } from "@typedintl/core/providers/next";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "rsc:next-react-server",
    code: `export { createNextIntl } from "@typedintl/core/providers/next";`,
    conditions: ["react-server"],
    // The RSC bundle runs on the server, so it may use `cookie` and `AsyncLocalStorage`.
    forbid: CLIENT_FORBIDDEN.filter(
      (forbidden) => forbidden !== "cookie" && forbidden !== "async_hooks",
    ),
  },
  {
    label: "client:icu-runtime",
    code: `export { registerCompiled } from "@typedintl/core/syntax/icu/runtime";`,
    forbid: CLIENT_FORBIDDEN,
    // The registry every precompiled catalog module imports: no ICU message/skeleton parser.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:icu-precompiled",
    code: `export * from "@typedintl/core/syntax/icu/precompiled";`,
    // Its `defineI18n({ persist: "cookie" })` writes `document.cookie` by design.
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    // What the build plugins alias `@typedintl/core/syntax/icu` to: same API, no parser.
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    label: "client:icu-precompiled-createIntl",
    code: `export { createIntl } from "@typedintl/core/syntax/icu/precompiled";`,
    forbid: CLIENT_FORBIDDEN,
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    // An ICU React app without the simple syntax: `createReactI18n(defineI18n(...))`.
    label: "client:icu-precompiled-react",
    code: `export { defineI18n } from "@typedintl/core/syntax/icu/precompiled";
export { createReactI18n } from "@typedintl/core/providers/react";`,
    forbid: CLIENT_FORBIDDEN.filter((forbidden) => forbidden !== "cookie"),
    forbidInputs: ICU_PARSER_INPUTS,
  },
  {
    // Namespaces load in browsers: the whole subpath stays free of server-only modules.
    label: "client:namespace",
    code: `export * from "@typedintl/core/namespace";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:forms",
    code: `export { formatError, applyTanStackApiErrors } from "@typedintl/core/forms";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    label: "client:forms-barrel",
    code: `export * from "@typedintl/core/forms";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    // The error client runs in browsers: the whole barrel stays free of server-only modules.
    label: "client:errors-barrel",
    code: `export * from "@typedintl/core/errors";`,
    forbid: CLIENT_FORBIDDEN,
  },
  {
    // What a registry module loads at startup: never the error client, problem factory or validator.
    label: "client:errors-registry",
    code: `export * from "@typedintl/core/errors/registry";`,
    forbid: CLIENT_FORBIDDEN,
    forbidInputs: ["dist/errors/index.js"],
  },
  {
    // Server middleware: it may use `cookie` and `AsyncLocalStorage`, never the ICU parser.
    label: "server:tanstack-start",
    code: `export * from "@typedintl/core/providers/tanstack-start";`,
    forbid: ["icu-messageformat-parser"],
    forbidInputs: ICU_PARSER_INPUTS,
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

/** A catalog module of `words`. */
const catalog = (words: Record<string, string>): string =>
  `export default ${JSON.stringify(words)};\n`;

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
  writeFileSync(join(appDir, "locales/en.ts"), catalog({ hello: "Hello" }));
  writeFileSync(join(appDir, "locales/th.ts"), catalog({ hello: "สวัสดี" }));
  writeFileSync(join(appDir, "src/App.tsx"), `export const App = () => <div>{t("hello")}</div>;\n`);
  writeFileSync(
    join(appDir, "typedintl.config.json"),
    JSON.stringify({
      defaultLocale: "en",
      locales: ["en", "th"],
      catalogs: ["locales/*.ts"],
      include: ["src/**/*.tsx"],
    }),
  );
  run(cliBin, ["check", "--format", "json"], appDir);
}

/** Check 4: both packages ship their release notes (`CHANGELOG.md`), README and license. */
function checkPackageFiles(appDir: string): void {
  for (const name of ["@typedintl/core", "@typedintl/cli"]) {
    for (const file of ["CHANGELOG.md", "README.md", "LICENSE"]) {
      if (!existsSync(join(appDir, "node_modules", name, file))) {
        throw new Error(`[typedintl] pack-smoke: ${name} does not ship ${file}`);
      }
    }
  }
}

/** Runs the smoke checks against an installed fixture. */
async function runChecks(appDir: string, tarballs: PackedTarballs): Promise<void> {
  checkNodeImports(appDir, tarballs.typedintlVersion);
  await checkBundles(appDir);
  checkCli(appDir, tarballs.cliVersion);
  checkPackageFiles(appDir);
}

/** An environment variable, or `fallback` when it is unset or empty. */
function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

/** Version of an installed workspace dependency, so the fixture reuses what the store has. */
function workspaceVersion(root: string, packageDir: string): string {
  const version = readVersion(resolve(root, packageDir, "package.json"));
  if (version.length === 0) {
    throw new Error(`[typedintl] pack-smoke: no version in ${packageDir}/package.json`);
  }
  return version;
}

/** TypeScript aliases from the CLI's devDependencies, installed beside the fixture's `typescript`. */
const EXTRA_TYPESCRIPTS = ["typescript-5.9", "typescript-6.0"] as const;

/**
 * Creates a second consumer with the peer dependencies and type packages installed, for the
 * `require()` and type checks. The type tooling defaults to the workspace's versions; CI's
 * minimum-versions job overrides them with `PACK_SMOKE_TYPESCRIPT`, `PACK_SMOKE_TYPES_REACT` and
 * `PACK_SMOKE_TYPES_NODE`.
 */
function installTypesFixture(root: string, typesDir: string, tarballs: PackedTarballs): void {
  writeFileSync(
    join(typesDir, "package.json"),
    JSON.stringify(
      {
        name: "typedintl-pack-smoke-types",
        private: true,
        type: "module",
        dependencies: {
          "@typedintl/core": fileSpec(tarballs.typedintlTarball),
          next: workspaceVersion(root, "packages/cli/node_modules/next"),
          react: workspaceVersion(root, "node_modules/react"),
          vite: workspaceVersion(root, "packages/cli/node_modules/vite"),
          zod: workspaceVersion(root, "node_modules/zod"),
        },
        devDependencies: {
          "@typedintl/cli": fileSpec(tarballs.cliTarball),
          "@types/node": env(
            "PACK_SMOKE_TYPES_NODE",
            workspaceVersion(root, "node_modules/@types/node"),
          ),
          "@types/react": env(
            "PACK_SMOKE_TYPES_REACT",
            workspaceVersion(root, "node_modules/@types/react"),
          ),
          typescript: env(
            "PACK_SMOKE_TYPESCRIPT",
            workspaceVersion(root, "node_modules/typescript"),
          ),
          // The other compilers the CLI is tested on, for the subpath-only check.
          ...Object.fromEntries(
            EXTRA_TYPESCRIPTS.map((alias) => [
              alias,
              `npm:typescript@${workspaceVersion(root, `packages/cli/node_modules/${alias}`)}`,
            ]),
          ),
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(typesDir, "pnpm-workspace.yaml"),
    `overrides:\n  "@typedintl/core": ${JSON.stringify(fileSpec(tarballs.typedintlTarball))}\n`,
  );
  run(PNPM, ["install", "--no-lockfile"], typesDir);
}

/** Whether an exports target holds declarations only (no module to import). */
const isTypesOnlyTarget = (target: unknown): boolean =>
  isObj(target) && Object.keys(target).every((condition) => condition === "types");

/**
 * Every importable specifier of an installed package (its exports map, without patterns and
 * without declaration-only entries).
 */
function packageSpecifiers(appDir: string, packageName: string): string[] {
  const manifest: unknown = JSON.parse(
    readFileSync(join(appDir, "node_modules", packageName, "package.json"), "utf8"),
  );
  const exportsMap = isObj(manifest) ? manifest["exports"] : undefined;
  if (!isObj(exportsMap)) throw new Error(`[typedintl] pack-smoke: ${packageName} has no exports`);
  return Object.keys(exportsMap)
    .filter((subpath) => subpath !== "./package.json" && !subpath.includes("*"))
    .filter((subpath) => !isTypesOnlyTarget(exportsMap[subpath]))
    .map((subpath) => `${packageName}${subpath.slice(1)}`);
}

/** Check 5: CommonJS callers can `require()` every subpath (Node >= 22.12 loads ESM that way). */
function checkRequire(typesDir: string, specifiers: readonly string[]): void {
  run(
    NODE,
    [
      "--input-type=commonjs",
      "-e",
      `for (const id of ${JSON.stringify(specifiers)}) { if (Object.keys(require(id)).length === 0) throw new Error("require(" + id + ") has no exports"); }`,
    ],
    typesDir,
  );
}

/** One `tsc` run of {@link compile}. */
interface Compile {
  readonly tsc: Invocation;
  /** Names the tsconfig file. */
  readonly name: string;
  readonly files: readonly string[];
  readonly resolution: readonly [module: string, moduleResolution: string];
  /** Start of the error message when it fails. */
  readonly what: string;
}

/** Writes a strict tsconfig for `files` and runs `tsc` on it; throws with the compiler output. */
function compile(typesDir: string, { tsc, name, files, resolution, what }: Compile): void {
  const [module, moduleResolution] = resolution;
  const tsconfig = `tsconfig.${name}.${moduleResolution}.json`;
  writeFileSync(
    join(typesDir, tsconfig),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        target: "es2022",
        lib: ["es2022", "dom"],
        module,
        moduleResolution,
        types: ["node"],
      },
      files,
    }),
  );
  try {
    run(tsc, ["-p", tsconfig, "--pretty", "false"], typesDir);
  } catch (error) {
    const output = isObj(error) ? `${str(error["stdout"]) ?? ""}${str(error["stderr"]) ?? ""}` : "";
    throw new Error(
      `[typedintl] pack-smoke: ${what} with moduleResolution ${moduleResolution}:\n${output}`,
      { cause: error },
    );
  }
}

const RESOLUTIONS = [
  ["esnext", "bundler"],
  ["node16", "node16"],
] as const;

/**
 * Check 6: the published `.d.ts` files type-check (`skipLibCheck: false`) when a strict consumer
 * imports every subpath, with `moduleResolution` `bundler` and `node16`.
 */
function checkTypes(typesDir: string, specifiers: readonly string[]): string {
  const imports = specifiers.map((id, idx) => `import * as m${idx} from "${id}";`);
  writeFileSync(
    join(typesDir, "index.ts"),
    [
      ...imports,
      `export const modules = [${specifiers.map((_id, idx) => `m${idx}`).join(", ")}];`,
      `import { createContractCheck } from "@typedintl/core/errors";`,
      `import { defineErrors, errorFacts } from "@typedintl/core/errors/registry";`,
      `const vendored = defineErrors({ name: "acme-api", version: "1.0.0", domains: ["cart"], codes: { "cart.limit": { status: 409, "x-acme": { legacyCode: 3002 } }, "cart.busy": { status: 503 } } } as const);`,
      `export const legacyCode: 3002 | undefined = errorFacts(vendored, "cart.limit")?.extensions["x-acme"].legacyCode;`,
      `export const fromNumber = (legacy: number): string | undefined => Object.keys(vendored.codes).find((code) => errorFacts(vendored, code)?.extensions["x-acme"]?.legacyCode === legacy);`,
      `export const checkContract: (header: string | null | undefined) => void = createContractCheck({ registry: vendored }, (issue) => issue.server);`,
      `const intl = m0.createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi {name}" } } as const });`,
      `export const text: string = intl.t("hi", { name: "Smoke" });`,
      "// @ts-expect-error -- `name` is required",
      `intl.t("hi");`,
      // Another language's plain words, checked against the main language's namespace.
      `const shop = m0.defineMessages({ total: "Total: {amount}", terms: "Read the <link>terms</link>", cart: { items: "{count} items" } });`,
      `export const de = { total: "Summe: {amount}", terms: "Lies die <link>AGB</link>", cart: { items: "{count} Artikel" } } satisfies m0.TranslationOf<typeof shop>;`,
      `export const missing = { total: "Summe: {amount}", terms: "Lies die <link>AGB</link>",`,
      "  // @ts-expect-error -- `cart.items` is missing",
      `  cart: {} } satisfies m0.TranslationOf<typeof shop>;`,
      `export const renamed = { terms: "Lies die <link>AGB</link>", cart: { items: "{count} Artikel" },`,
      "  // @ts-expect-error -- `{amount}` renamed",
      `  total: "Summe: {sum}" } satisfies m0.TranslationOf<typeof shop>;`,
      `export const dropped = { total: "Summe: {amount}", cart: { items: "{count} Artikel" },`,
      "  // @ts-expect-error -- the `<link>` tag is dropped",
      `  terms: "Lies die AGB" } satisfies m0.TranslationOf<typeof shop>;`,
      // A hook's mock fits its generic signature with no cast.
      `import { createUseLocaleMock } from "@typedintl/core/testing";`,
      `import type { useLocale } from "@typedintl/core/providers/react";`,
      `export const mock: typeof useLocale = createUseLocaleMock("en");`,
      // And a bound hook's, whose locales it reads, with no type argument.
      `type BoundLocale = () => readonly ["en" | "th", (locale: "en" | "th") => Promise<void>];`,
      `const ask = (locale: "en" | "th"): string => locale;`,
      `export const bound: BoundLocale = createUseLocaleMock("en", (locale) => { ask(locale); });`,
      "// @ts-expect-error -- a locale the hook lacks",
      `export const other: BoundLocale = createUseLocaleMock<"fr">("fr");`,
      // A bundled namespace's words, in every language.
      `import { bundledWords } from "@typedintl/core/namespace";`,
      `const fatal = m0.defineMessages({ title: "Broken" }, { bundled: true });`,
      `export const title: string | undefined = bundledWords(fatal)["de"]?.title;`,
      "// @ts-expect-error -- a namespace that loads",
      `bundledWords(shop);`,
      "",
    ].join("\n"),
  );
  const tsc = installedBin(typesDir, "typescript", "tsc");
  for (const resolution of RESOLUTIONS) {
    compile(typesDir, {
      tsc,
      name: "index",
      files: ["index.ts"],
      resolution,
      what: "the published types fail",
    });
  }
  return run(tsc, ["--version"], typesDir).trim();
}

/**
 * Check 7: a program that imports only `@typedintl/core/syntax/icu` (and `/errors`), never the bare
 * package, still gets ICU param types and the error-copy checks. The syntax's `declare module`
 * augmentation of the root applies only where the root is loaded, so the published chunk must load
 * it. Every `@ts-expect-error` here goes unused, and fails the compile, if it does not. Runs with
 * the fixture's TypeScript and each of {@link EXTRA_TYPESCRIPTS}.
 */
function checkSubpathOnlyTypes(typesDir: string): string[] {
  writeFileSync(
    join(typesDir, "icu-only.ts"),
    [
      `import { defineErrors, errorMessages, p } from "@typedintl/core/errors";`,
      `import { createIntl, icuSyntax } from "@typedintl/core/syntax/icu";`,
      `const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi {name}", items: "{n, plural, one {# item} other {# items}}" } } as const });`,
      `export const text: string = intl.t("hi", { name: "Smoke" });`,
      `export const items: string = intl.t("items", { n: 2 });`,
      "// @ts-expect-error -- `name` is required",
      `intl.t("hi");`,
      "// @ts-expect-error -- `nam` is not a param of the message",
      `intl.t("hi", { nam: "Smoke" });`,
      "// @ts-expect-error -- a plural counts a number",
      `intl.t("items", { n: "many" });`,
      `const errors = defineErrors({ name: "smoke", version: "1.0.0", domains: ["cart"], enums: { reason: ["expired", "used"] }, codes: { "cart.stale": { status: 409, params: { reason: p.enum("reason") } } } });`,
      `const check = errorMessages(errors, icuSyntax, { part: true });`,
      `check({ cart: { stale: { message: "{reason, select, expired {Expired.} other {Changed.}}" } } });`,
      "// @ts-expect-error -- `refund` is not a value of the enum",
      `check({ cart: { stale: { message: "{reason, select, refund {Refunded.} other {Changed.}}" } } });`,
      "",
    ].join("\n"),
  );
  const versions: string[] = [];
  for (const alias of ["typescript", ...EXTRA_TYPESCRIPTS]) {
    const tsc = installedBin(typesDir, alias, "tsc");
    const version = run(tsc, ["--version"], typesDir).trim();
    for (const resolution of RESOLUTIONS) {
      compile(typesDir, {
        tsc,
        name: "icu-only",
        files: ["icu-only.ts"],
        resolution,
        what: `a program importing only /syntax/icu loses its param types on ${version}`,
      });
    }
    versions.push(version);
  }
  return versions;
}

async function main(): Promise<void> {
  const typesOnly = process.argv.includes("--types-only");
  const workDir = mkdtempSync(join(tmpdir(), "typedintl-pack-smoke-"));
  const tarballDir = join(workDir, "tarballs");
  const appDir = join(workDir, "consumer");
  const typesDir = join(workDir, "types-consumer");
  mkdirSync(tarballDir, { recursive: true });
  mkdirSync(appDir, { recursive: true });
  mkdirSync(typesDir, { recursive: true });

  try {
    const root = process.cwd();
    const tarballs = packTarballs(root, tarballDir);
    if (!typesOnly) {
      installFixture(appDir, tarballs);
      await runChecks(appDir, tarballs);
    }
    installTypesFixture(root, typesDir, tarballs);
    const specifiers = [
      ...packageSpecifiers(typesDir, "@typedintl/core"),
      ...packageSpecifiers(typesDir, "@typedintl/cli"),
    ];
    // `node --import @typedintl/cli/register` hooks: a side effect with top-level await (it reads
    // the config before the app's first import), never `require()`d and with no exports.
    if (!typesOnly) {
      checkRequire(
        typesDir,
        specifiers.filter((specifier) => specifier !== "@typedintl/cli/register"),
      );
    }
    const tscVersion = checkTypes(typesDir, specifiers);
    const subpathVersions = checkSubpathOnlyTypes(typesDir).join(", ");
    console.log(
      typesOnly
        ? `pack:smoke --types-only PASSED (${tscVersion}, bundler and node16; /syntax/icu alone with ${subpathVersions})`
        : `pack:smoke PASSED (all subpaths, react-server, zero client leaks, CLI check, shipped files, require(), types with ${tscVersion}, /syntax/icu alone with ${subpathVersions})`,
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

await main();
