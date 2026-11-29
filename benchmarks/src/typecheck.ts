/**
 * Type-checking cost: `tsc --noEmit` on a project with a 2,000-key catalog (40 sections × 50 keys,
 * same mix as the other scale catalogs) and one typed call per key, using each library's own
 * typed approach. The same project with 10 keys is the baseline, so the delta is the catalog's
 * cost rather than loading the library's declarations.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type ScaleMessage, scaleMessages } from "./messages.ts";
import { GEN, ROOT, writeFile } from "./paths.ts";

export const TYPED_LIBS = [
  "typedintl-simple",
  "typedintl-icu",
  "i18next",
  "use-intl",
  "formatjs",
  "typesafe-i18n",
  "paraglide",
] as const;
export type TypedLib = (typeof TYPED_LIBS)[number];

export const TYPED_NOTES: Record<TypedLib, string> = {
  "typedintl-simple": "`as const` catalog; keys and `{param}` names inferred",
  "typedintl-icu": "`as const` catalog + `icuSyntax`; ICU params and types inferred",
  i18next: "`CustomTypeOptions.resources`; keys, `{{params}}` and plural `count`",
  "use-intl": "`createTranslator` with typed `messages`; ICU args inferred",
  formatjs: "`FormatjsIntl.Message` ids augmentation; ids only, values untyped",
  "typesafe-i18n":
    "`typesafeI18nObject` (the generator needs the TypeScript JS API, which TypeScript 7 does not ship)",
  paraglide: "generated JS with JSDoc types (`allowJs`), the compiler's default output",
};

export const UNTYPED_NOTES = {
  lingui: "message ids are not typed (macros extract them)",
  rosetta: "keys are plain strings",
} as const;

type Nested = Record<string, Record<string, unknown>>;

const split = (key: string): [string, string] => {
  const [section = "", item = ""] = key.split("_");
  return [section, item];
};

function nest(messages: readonly ScaleMessage[], render: (m: ScaleMessage) => unknown): Nested {
  const out: Nested = {};
  for (const message of messages) {
    const [section, item] = split(message.key);
    (out[section] ??= {})[item] = render(message);
  }
  return out;
}

const icuText = (m: ScaleMessage): string => {
  if (m.kind === "text") return m.text.en;
  if (m.kind === "interp")
    return `${m.parts.en[0]}{firstName}${m.parts.en[1]}{lastName}${m.parts.en[2]}`;
  return `{count, plural, =0 {${m.forms.en.zero}} one {${m.forms.en.one}} other {${m.forms.en.other}}}`;
};
const simpleText = (m: ScaleMessage): unknown => {
  if (m.kind === "plural") {
    return {
      zero: m.forms.en.zero,
      one: m.forms.en.one.replace("#", "{count}"),
      other: m.forms.en.other.replace("#", "{count}"),
    };
  }
  return m.kind === "text" ? m.text.en : icuText(m);
};
const typesafeText = (m: ScaleMessage): string => {
  if (m.kind !== "plural") return icuText(m);
  const { zero, one, other } = m.forms.en;
  return `{{count:${zero}|${one.replace("#", "??")}|${other.replace("#", "??")}}}`;
};
const braces = (text: string): string =>
  text.replaceAll("{firstName}", "{{firstName}}").replaceAll("{lastName}", "{{lastName}}");

const P = `{ firstName: "Ada", lastName: "Lovelace" }`;
const dotted = (key: string): string => split(key).join(".");

function calls(
  messages: readonly ScaleMessage[],
  fn: (m: ScaleMessage, key: string) => string,
): string {
  return messages.map((message) => `${fn(message, dotted(message.key))};`).join("\n");
}

const catalogTs = (value: unknown): string =>
  `export const en = ${JSON.stringify(value, null, 1)} as const;\n`;

interface Project {
  files: Record<string, string>;
  compilerOptions?: Record<string, unknown>;
}

function project(lib: TypedLib, messages: readonly ScaleMessage[]): Project {
  switch (lib) {
    case "typedintl-simple":
      return {
        files: {
          "catalog.ts": catalogTs(nest(messages, simpleText)),
          "usage.ts": `import { createIntl } from "typedintl";\nimport { en } from "./catalog.ts";\nconst { t } = createIntl({ defaultLocale: "en", locales: { en } });\n${calls(messages, (m, k) => (m.kind === "text" ? `t("${k}")` : m.kind === "interp" ? `t("${k}", ${P})` : `t.match("${k}", "one", { count: 3 })`))}\n`,
        },
      };
    case "typedintl-icu":
      return {
        files: {
          "catalog.ts": catalogTs(nest(messages, icuText)),
          "usage.ts": `import { createIntl } from "typedintl";\nimport { icuSyntax } from "typedintl/syntax/icu";\nimport { en } from "./catalog.ts";\nconst { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });\n${calls(messages, (m, k) => (m.kind === "text" ? `t("${k}")` : m.kind === "interp" ? `t("${k}", ${P})` : `t("${k}", { count: 3 })`))}\n`,
        },
      };
    case "i18next": {
      const catalog: Nested = {};
      for (const m of messages) {
        const [section, item] = split(m.key);
        const target = (catalog[section] ??= {});
        if (m.kind === "plural") {
          target[`${item}_zero`] = m.forms.en.zero;
          target[`${item}_one`] = m.forms.en.one.replace("#", "{{count}}");
          target[`${item}_other`] = m.forms.en.other.replace("#", "{{count}}");
        } else target[item] = braces(icuText(m));
      }
      return {
        files: {
          "catalog.ts": catalogTs(catalog),
          "usage.ts": `import i18next from "i18next";\nimport type { en } from "./catalog.ts";\ndeclare module "i18next" {\n  interface CustomTypeOptions { resources: { translation: typeof en } }\n}\nconst t = i18next.t;\n${calls(messages, (m, k) => (m.kind === "text" ? `t("${k}")` : m.kind === "interp" ? `t("${k}", ${P})` : `t("${k}", { count: 3 })`))}\n`,
        },
      };
    }
    case "use-intl":
      return {
        files: {
          "catalog.ts": catalogTs(nest(messages, icuText)),
          "usage.ts": `import { createTranslator } from "use-intl/core";\nimport { en } from "./catalog.ts";\nconst t = createTranslator({ locale: "en", messages: en });\n${calls(messages, (m, k) => (m.kind === "text" ? `t("${k}")` : m.kind === "interp" ? `t("${k}", ${P})` : `t("${k}", { count: 3 })`))}\n`,
        },
      };
    case "formatjs": {
      const flat = Object.fromEntries(messages.map((m) => [dotted(m.key), icuText(m)]));
      return {
        files: {
          "catalog.ts": catalogTs(flat),
          "usage.ts": `import { createIntl } from "@formatjs/intl";\nimport { en } from "./catalog.ts";\ndeclare global {\n  namespace FormatjsIntl {\n    interface Message { ids: keyof typeof en }\n  }\n}\nconst intl = createIntl({ locale: "en", messages: en });\n${calls(messages, (m, k) => (m.kind === "text" ? `intl.formatMessage({ id: "${k}" })` : m.kind === "interp" ? `intl.formatMessage({ id: "${k}" }, ${P})` : `intl.formatMessage({ id: "${k}" }, { count: 3 })`))}\n`,
        },
      };
    }
    case "typesafe-i18n":
      return {
        files: {
          "catalog.ts": catalogTs(nest(messages, typesafeText)),
          "usage.ts": `import { typesafeI18nObject } from "typesafe-i18n";\nimport { en } from "./catalog.ts";\nconst LL = typesafeI18nObject("en", en);\n${calls(messages, (m, k) => (m.kind === "text" ? `LL.${k}()` : m.kind === "interp" ? `LL.${k}(${P})` : `LL.${k}({ count: 3 })`))}\n`,
        },
      };
    case "paraglide":
      // Filled in by `writeParaglideProject` (needs the compiler); usage only here.
      return {
        files: {
          "usage.ts": `import { m } from "./paraglide/messages.js";\n${calls(messages, (msg, k) => (msg.kind === "text" ? `m["${k}"]()` : msg.kind === "interp" ? `m["${k}"](${P})` : `m["${k}"]({ count: 3 })`))}\n`,
        },
        compilerOptions: { allowJs: true, checkJs: false },
      };
  }
}

export const projectDir = (lib: TypedLib, keys: number): string =>
  join(GEN, "tsc", `${lib}-${keys}`);

export async function writeTypecheckProjects(
  keyCounts: readonly number[],
  compileParaglide: (dir: string, messages: readonly ScaleMessage[]) => Promise<void>,
): Promise<void> {
  for (const keys of keyCounts) {
    const messages = scaleMessages(keys);
    for (const lib of TYPED_LIBS) {
      const dir = projectDir(lib, keys);
      rmSync(dir, { recursive: true, force: true });
      const { files, compilerOptions } = project(lib, messages);
      for (const [name, contents] of Object.entries(files)) writeFile(join(dir, name), contents);
      if (lib === "paraglide") await compileParaglide(join(dir, "paraglide"), messages);
      writeFile(
        join(dir, "tsconfig.json"),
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
            lib: ["ES2022", "DOM"],
            ...compilerOptions,
          },
          include: ["*.ts"],
        }),
      );
    }
  }
}

/** Wall-clock milliseconds of one `tsc -p` run; throws on type errors (a broken setup). */
export function runTsc(dir: string): number {
  const started = performance.now();
  const result = spawnSync(
    join(ROOT, "node_modules/.bin/tsc"),
    ["-p", join(dir, "tsconfig.json")],
    {
      encoding: "utf8",
      timeout: 300_000,
    },
  );
  const ms = performance.now() - started;
  if (result.status !== 0) {
    throw new Error(`tsc failed in ${dir}:\n${(result.stdout + result.stderr).slice(0, 2000)}`);
  }
  return ms;
}

const BAD_CALL: Record<TypedLib, string> = {
  "typedintl-simple": `t("nope.missing")`,
  "typedintl-icu": `t("nope.missing")`,
  i18next: `t("nope.missing")`,
  "use-intl": `t("nope.missing")`,
  formatjs: `intl.formatMessage({ id: "nope.missing" })`,
  "typesafe-i18n": `LL.nope()`,
  paraglide: `m["nope.missing"]()`,
};

/** Proves typing is active: the same project with one unknown key must fail to type-check. */
export function verifyTyped(lib: TypedLib, keys: number): void {
  const dir = projectDir(lib, keys);
  const usage = join(dir, "usage.ts");
  const original = readFileSync(usage, "utf8");
  writeFile(usage, `${original}${BAD_CALL[lib]};\n`);
  try {
    const result = spawnSync(
      join(ROOT, "node_modules/.bin/tsc"),
      ["-p", join(dir, "tsconfig.json")],
      {
        encoding: "utf8",
        timeout: 300_000,
      },
    );
    if (result.status === 0)
      throw new Error(`${lib}: an unknown key type-checks, so keys are not typed`);
  } finally {
    writeFile(usage, original);
  }
}
