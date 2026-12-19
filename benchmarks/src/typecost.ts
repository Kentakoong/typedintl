/**
 * Type cost of namespaced catalogs: `tsc --noEmit --extendedDiagnostics` on an app of N namespaces
 * × K keys × L locales, on TypeScript 7 and 5.9, in two forms of the same words:
 *
 * - `namespaces`: the form 0.4 recommends. A namespace is its main-language module
 *   (`export default defineMessages({ ... })`), imported by a name with no language
 *   (`#locales/<ns>`); every other language is `export default { ... } satisfies
 *   TranslationOf<typeof ns>`; code takes `t` from the handle (`await intl.loadNamespace(ns)`).
 * - `catalog`: one typed catalog of string namespaces, still supported for whole-catalog apps and
 *   the form 0.3 documented for split catalogs: `as const` modules, `LocaleShape<typeof source>` for
 *   the other languages, an index of the main language typing `lazyMessages<typeof en>()`, and
 *   `t.scope("<ns>")`.
 *
 * Both are generated in a temporary directory whose `node_modules` links this package's, so they
 * type-check against the workspace build. Nothing is written to the repository.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { ROOT } from "./paths.ts";

const env = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

/** N × K × L: 564 namespaces of 140 keys (20 groups of 7) in 12 locales. */
export const TYPECOST_SHAPE = {
  namespaces: env("BENCH_TYPECOST_NAMESPACES", 564),
  groups: 20,
  perGroup: 7,
  locales: ["en", "de", "fr", "es", "it", "pt", "nl", "sv", "pl", "ja", "th", "vi"],
} as const;

export const TYPECOST_FORMS = ["namespaces", "catalog"] as const;
export type TypecostForm = (typeof TYPECOST_FORMS)[number];

export const TYPESCRIPTS = {
  "7": "typescript",
  "5.9": "typescript-5.9",
} as const;
export type TypescriptVersion = keyof typeof TYPESCRIPTS;

export interface TypecostCell {
  /** `Check time`, milliseconds (median of the runs). */
  checkMs: number;
  /** `Total time`, milliseconds (median). */
  totalMs: number;
  /** Wall clock of the `tsc` process, milliseconds (median). */
  wallMs: number;
  /** `Memory used`, KiB (median). */
  memoryKiB: number;
  instantiations: number;
  types: number;
  runs: number[];
}

export interface TypecostResults {
  shape: { namespaces: number; keys: number; locales: number; files: number };
  cells: Record<TypecostForm, Partial<Record<TypescriptVersion, TypecostCell>>>;
}

const RUNS = 3;

/** Words of namespace `n` in `locale`: plain text, two placeholders, a plural and a tag. */
function words(locale: string, n: number): string {
  const { groups, perGroup } = TYPECOST_SHAPE;
  const message = (g: number, k: number): string =>
    k % 7 === 3
      ? `${locale} ${n} hello {name}, you have {count, number}`
      : k % 7 === 5
        ? `{count, plural, one {# ${locale} item} other {# ${locale} items}}`
        : k % 7 === 6
          ? `${locale} see <link>terms ${n}</link>`
          : `${locale} message ${n}.${g}.${k}`;
  const group = (g: number): string =>
    `  g${g}: {\n${Array.from({ length: perGroup }, (_, k) => `    k${k}: ${JSON.stringify(message(g, k))},`).join("\n")}\n  },`;
  return `{\n${Array.from({ length: groups }, (_, g) => group(g)).join("\n")}\n}`;
}

/** Typed calls of one namespace's translator `t`: a plain key, placeholders, a plural. */
const calls = (n: number): string =>
  `t("g${n % 20}.k0");\nt("g${n % 20}.k3", { name: "Ada", count: 3 });\nt("g${n % 20}.k5", { count: 3 });\n`;

const ns = (n: number): string => `ns${n}`;

type Files = Map<string, string>;

function namespacesForm(files: Files, count: number, bad: boolean): void {
  const { locales } = TYPECOST_SHAPE;
  files.set(
    "package.json",
    JSON.stringify({ type: "module", imports: { "#locales/*": "./locales/en/*.ts" } }),
  );
  files.set(
    "i18n.ts",
    `import { defineI18n } from "@typedintl/core";\nimport { namespaces } from "@typedintl/core/namespace";\nimport { icuSyntax } from "@typedintl/core/syntax/icu";\nexport const i18n = defineI18n({ locales: ${JSON.stringify(locales)}, syntax: icuSyntax, load: namespaces() });\n`,
  );
  for (let n = 0; n < count; n++) {
    for (const locale of locales) {
      files.set(
        `locales/${locale}/${ns(n)}.ts`,
        locale === "en"
          ? `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words(locale, n)});\n`
          : `import type { TranslationOf } from "@typedintl/core";\nimport type source from "#locales/${ns(n)}";\n\nexport default ${words(locale, n)} satisfies TranslationOf<typeof source>;\n`,
      );
    }
    files.set(
      `use/${ns(n)}.ts`,
      `import source from "#locales/${ns(n)}";\nimport { i18n } from "../i18n.ts";\n\nconst t = await i18n.intl.loadNamespace(source);\n${calls(n)}${bad && n === 0 ? `t("g0.nope");\n` : ""}`,
    );
  }
}

function catalogForm(files: Files, count: number, bad: boolean): void {
  const { locales } = TYPECOST_SHAPE;
  files.set("package.json", JSON.stringify({ type: "module" }));
  files.set(
    "i18n.ts",
    `import { defineI18n, lazyMessages } from "@typedintl/core";\nimport { icuSyntax } from "@typedintl/core/syntax/icu";\nimport type * as en from "./locales/en/index.ts";\nexport const i18n = defineI18n({\n  locales: ${JSON.stringify(locales)},\n  syntax: icuSyntax,\n  messages: lazyMessages<typeof en>(),\n  load: async (locale, namespace) => (await import(\`./locales/\${locale}/\${namespace}.ts\`)) as Record<string, unknown>,\n});\n`,
  );
  const index: string[] = [];
  for (let n = 0; n < count; n++) {
    index.push(`export { ${ns(n)} } from "./${ns(n)}.ts";`);
    for (const locale of locales) {
      files.set(
        `locales/${locale}/${ns(n)}.ts`,
        locale === "en"
          ? `export const ${ns(n)} = ${words(locale, n)} as const;\n`
          : `import type { LocaleShape } from "@typedintl/core";\nimport type { ${ns(n)} as source } from "../en/${ns(n)}.ts";\n\nexport const ${ns(n)}: LocaleShape<typeof source> = ${words(locale, n)};\n`,
      );
    }
    files.set(
      `use/${ns(n)}.ts`,
      `import { i18n } from "../i18n.ts";\n\nconst t = i18n.intl.t.scope("${ns(n)}");\n${calls(n)}${bad && n === 0 ? `t("g0.nope");\n` : ""}`,
    );
  }
  files.set("locales/en/index.ts", `${index.join("\n")}\n`);
}

/** Writes one form's project into a new temporary directory and returns it. */
function writeProject(form: TypecostForm, count: number, bad = false): string {
  const dir = mkdtempSync(join(os.tmpdir(), `typedintl-typecost-${form}-`));
  const files: Files = new Map();
  (form === "namespaces" ? namespacesForm : catalogForm)(files, count, bad);
  files.set(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        allowImportingTsExtensions: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
        lib: ["ES2022"],
      },
      include: ["**/*.ts"],
    }),
  );
  for (const [file, text] of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
}

interface Run {
  ok: boolean;
  output: string;
  wallMs: number;
}

function tsc(version: TypescriptVersion, dir: string): Run {
  const bin = join(ROOT, "node_modules", TYPESCRIPTS[version], "bin", "tsc");
  const started = performance.now();
  const result = spawnSync(
    process.execPath,
    [bin, "-p", join(dir, "tsconfig.json"), "--extendedDiagnostics"],
    { encoding: "utf8", timeout: 900_000, maxBuffer: 256 * 1024 * 1024 },
  );
  return {
    ok: result.status === 0,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    wallMs: performance.now() - started,
  };
}

/** A number from `--extendedDiagnostics` (`Check time: 1.23s`, `Memory used: 12345K`). */
function diagnostic(output: string, name: string): number {
  const match = new RegExp(`^${name}:\\s+([\\d.]+)`, "mu").exec(output);
  if (match?.[1] === undefined) throw new Error(`tsc printed no "${name}"`);
  return Number(match[1]);
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/** Typing must be active: an unknown key fails, in each form, on each TypeScript. */
function verify(form: TypecostForm): void {
  const good = writeProject(form, 2);
  const bad = writeProject(form, 2, true);
  try {
    for (const version of Object.keys(TYPESCRIPTS) as TypescriptVersion[]) {
      const ok = tsc(version, good);
      if (!ok.ok)
        throw new Error(`typecost ${form} (TS ${version}) fails:\n${ok.output.slice(0, 2000)}`);
      if (tsc(version, bad).ok) {
        throw new Error(`typecost ${form} (TS ${version}): an unknown key type-checks`);
      }
    }
  } finally {
    rmSync(good, { recursive: true, force: true });
    rmSync(bad, { recursive: true, force: true });
  }
}

export function measureTypecost(log: (line: string) => void): TypecostResults {
  const { namespaces, groups, perGroup, locales } = TYPECOST_SHAPE;
  for (const form of TYPECOST_FORMS) verify(form);
  const dirs = Object.fromEntries(
    TYPECOST_FORMS.map((form) => [form, writeProject(form, namespaces)]),
  ) as Record<TypecostForm, string>;
  const samples: Record<
    string,
    {
      check: number[];
      total: number[];
      wall: number[];
      memory: number[];
      instantiations: number;
      types: number;
    }
  > = {};
  try {
    for (let run = 0; run < RUNS; run++) {
      // Alternate the order, so a busy machine does not favour whichever runs first.
      const order = run % 2 === 0 ? [...TYPECOST_FORMS] : [...TYPECOST_FORMS].reverse();
      for (const form of order) {
        for (const version of Object.keys(TYPESCRIPTS) as TypescriptVersion[]) {
          const result = tsc(version, dirs[form]);
          if (!result.ok) {
            throw new Error(
              `typecost ${form} (TS ${version}) fails:\n${result.output.slice(0, 2000)}`,
            );
          }
          const entry = (samples[`${form}/${version}`] ??= {
            check: [],
            total: [],
            wall: [],
            memory: [],
            instantiations: diagnostic(result.output, "Instantiations"),
            types: diagnostic(result.output, "Types"),
          });
          entry.check.push(diagnostic(result.output, "Check time") * 1000);
          entry.total.push(diagnostic(result.output, "Total time") * 1000);
          entry.wall.push(result.wallMs);
          entry.memory.push(diagnostic(result.output, "Memory used"));
        }
      }
      log(`typecost run ${run + 1}/${RUNS}`);
    }
  } finally {
    for (const dir of Object.values(dirs)) rmSync(dir, { recursive: true, force: true });
  }
  const cells = { namespaces: {}, catalog: {} } as TypecostResults["cells"];
  for (const form of TYPECOST_FORMS) {
    for (const version of Object.keys(TYPESCRIPTS) as TypescriptVersion[]) {
      const s = samples[`${form}/${version}`];
      if (s === undefined) continue;
      cells[form][version] = {
        checkMs: median(s.check),
        totalMs: median(s.total),
        wallMs: median(s.wall),
        memoryKiB: median(s.memory),
        instantiations: s.instantiations,
        types: s.types,
        runs: s.check,
      };
    }
  }
  return {
    shape: {
      namespaces,
      keys: groups * perGroup,
      locales: locales.length,
      files: namespaces * (locales.length + 1) + 1,
    },
    cells,
  };
}
