/**
 * Seeded synthetic typedintl project generator for determinism, worker-pool and scaling tests.
 * The same options always write the same files. Every rule `typedintl check` reports is seeded:
 * missing and extra keys, ICU syntax errors, param parity, plural gaps, unused and undefined keys,
 * dynamic keys, hardcoded text and error-contract issues.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Options for {@link generateProject}. */
export interface ProjectOptions {
  /** Source files under `src/`. */
  readonly files: number;
  readonly locales: readonly string[];
  /** Catalog keys per locale (split over `namespaces`). */
  readonly keys: number;
  readonly namespaces: number;
  /** Error codes in `errors.registry.json`; `0` leaves the error contract out. */
  readonly codes: number;
  readonly seed?: number | undefined;
  /** Extra non-i18n lines per source file. @default 30 */
  readonly padding?: number | undefined;
  /** `typedintl.config.json` `workers` value. @default unset */
  readonly workers?: boolean | number | undefined;
  /**
   * Also write each base-locale namespace a second time as `.ts` next to its `.json`, with a few
   * conflicting values, so diagnostics depend on catalog merge order.
   * @default true
   */
  readonly duplicateNamespaces?: boolean | undefined;
}

type Random = () => number;
type Kind = "plain" | "var" | "tag" | "plural" | "select" | "number";

interface KeyDef {
  readonly ns: string;
  readonly path: readonly string[];
  readonly kind: Kind;
}

const WORDS =
  "alpha beta gamma delta save cancel open close order cart item user profile account settings billing invoice upload download share delete restore archive search filter sort export import review approve reject".split(
    " ",
  );
const KIND_POOL: readonly Kind[] = [
  "plain",
  "plain",
  "plain",
  "var",
  "tag",
  "plural",
  "select",
  "number",
];

function mulberry32(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <TItem>(random: Random, items: readonly TItem[]): TItem => {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() from an empty list");
  return item;
};

const words = (random: Random, count: number): string =>
  Array.from({ length: count }, () => pick(random, WORDS)).join(" ");

/** A JSON object file (such as a generated `typedintl.config.json`). */
export function readJsonObject(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(parsed)) throw new TypeError(`${file} is not a JSON object`);
  return parsed;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function setDeep(target: Record<string, unknown>, parts: readonly string[], value: unknown): void {
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    const existing = cursor[part];
    if (isRecord(existing)) {
      cursor = existing;
    } else {
      const created: Record<string, unknown> = {};
      cursor[part] = created;
      cursor = created;
    }
  }
  const leaf = parts.at(-1);
  if (leaf !== undefined) cursor[leaf] = value;
}

function pluralCats(locale: string): readonly string[] {
  return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
}

function makeMessage(kind: Kind, text: string, locale: string, complete: boolean): string {
  switch (kind) {
    case "plain":
      return text;
    case "var":
      return `${text} {name}`;
    case "tag":
      return `${text} <b>{name}</b>`;
    case "plural": {
      const cats = complete
        ? pluralCats(locale)
        : ["one", "other"].filter((cat) => cat === "other" || pluralCats(locale).includes(cat));
      return `{count, plural, ${cats.map((cat) => `${cat} {# ${text} ${cat}}`).join(" ")}}`;
    }
    case "select":
      return `{gender, select, male {${text} he} female {${text} she} other {${text} they}}`;
    case "number":
      return `${text} {count, number}`;
    default:
      return text;
  }
}

function writer(root: string) {
  return (rel: string, content: string): void => {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
}

function keyDefinitions(random: Random, options: ProjectOptions): KeyDef[] {
  const perNs = Math.max(1, Math.floor(options.keys / options.namespaces));
  const defs: KeyDef[] = [];
  for (let nsIndex = 0; nsIndex < options.namespaces; nsIndex++) {
    for (let index = 0; index < perNs; index++) {
      const leaf = pick(random, ["label", "title", "hint"]);
      defs.push({
        ns: `ns${nsIndex}`,
        path: [`section${index % 10}`, `item${Math.floor(index / 10)}_${index}`, leaf],
        kind: pick(random, KIND_POOL),
      });
    }
  }
  return defs;
}

const tsModule = (catalog: unknown): string =>
  `import { composeCatalogs } from "@typedintl/core";\n\nconst base = ${JSON.stringify(catalog, null, 2)} as const;\n\nexport default composeCatalogs(base);\n`;

function writeCatalogs(
  random: Random,
  write: (rel: string, content: string) => void,
  defs: readonly KeyDef[],
  options: ProjectOptions,
): void {
  const base = options.locales[0] ?? "en";
  for (const [localeIndex, locale] of options.locales.entries()) {
    const isBase = locale === base;
    for (let nsIndex = 0; nsIndex < options.namespaces; nsIndex++) {
      const ns = `ns${nsIndex}`;
      const catalog: Record<string, unknown> = {};
      defs.forEach((def, index) => {
        if (def.ns !== ns) return;
        if (!isBase && index % 97 === localeIndex) return; // missing key
        let message = makeMessage(
          def.kind,
          `${words(random, 3)} ${locale} ${index}`,
          locale,
          index % 53 !== 0,
        );
        if (!isBase && index % 149 === 7) message = `${message} {broken`; // ICU syntax error
        if (!isBase && index % 121 === 3 && def.kind === "var")
          message = message.replace("{name}", "{nom}");
        setDeep(catalog, def.path, message);
      });
      if (!isBase && nsIndex === 0) setDeep(catalog, ["orphan", `extra_${locale}`], "extra");
      const rel = `locales/${locale}/${ns}`;
      write(`${rel}.json`, `${JSON.stringify(catalog, null, 2)}\n`);
      if (isBase && options.duplicateNamespaces !== false) {
        // Same namespace again, with some conflicting values: merge order decides the result.
        const conflict: Record<string, unknown> = {};
        defs.forEach((def, index) => {
          if (def.ns === ns && index % 11 === 0)
            setDeep(conflict, def.path, `Override {other${index}} ${index}`);
        });
        write(`${rel}.ts`, tsModule(conflict));
      }
    }
  }
}

function writeErrors(write: (rel: string, content: string) => void, options: ProjectOptions): void {
  if (options.codes === 0) return;
  const domains = ["auth", "billing", "orders", "upload", "validation"];
  const codes: Record<string, unknown> = {};
  const list: { code: string; param: string | undefined }[] = [];
  for (let index = 0; index < options.codes; index++) {
    const code = `${domains[index % domains.length] ?? "auth"}.code_${index}`;
    const param = ["name", "count", undefined][index % 3];
    const params =
      param === undefined ? {} : { [param]: { type: param === "name" ? "string" : "integer" } };
    codes[code] = { status: 400 + (index % 20), params, title: `Title ${index}` };
    list.push({ code, param });
  }
  write(
    "errors.registry.json",
    `${JSON.stringify({ name: "synthetic-api", version: "1.0.0", domains, codes }, null, 2)}\n`,
  );
  for (const [localeIndex, locale] of options.locales.entries()) {
    const errors: Record<string, unknown> = {
      generic: { client: "Client", server: "Server", network: "Network" },
    };
    list.forEach(({ code, param }, index) => {
      if (localeIndex > 0 && index % 17 === localeIndex) return; // missing error message
      let message =
        param === undefined ? `Fail ${index} ${locale}` : `${param} {${param}} ${locale}`;
      if (index % 13 === 1) message = `Bad {extra} ${locale}`; // unknown param
      setDeep(errors, [...code.split("."), "message"], message);
    });
    write(`locales/${locale}/errors.json`, `${JSON.stringify(errors, null, 2)}\n`);
  }
}

function paramsFor(kind: Kind): string {
  if (kind === "tag") return ", { name, b: (chunks: string) => chunks }";
  if (kind === "var") return ", { name }";
  if (kind === "plural" || kind === "number") return ", { count }";
  if (kind === "select") return ", { gender: name }";
  return "";
}

function sourceFile(
  random: Random,
  defs: readonly KeyDef[],
  index: number,
  padding: number,
): string {
  const tsx = index % 3 !== 0;
  const ns = `ns${Math.floor(random() * 4)}`;
  const lines = [
    `import { useTranslations } from "typedintl/react";`,
    "",
    tsx
      ? `export function Comp${index}({ name, count }: { name: string; count: number }) {`
      : `export function util${index}(name: string, count: number) {`,
    "  const t = useTranslations();",
  ];
  const calls = 4 + Math.floor(random() * 8);
  for (let call = 0; call < calls; call++) {
    const def = pick(
      random,
      defs.filter((_, at) => at % 7 !== 0),
    ); // ~1/7 of keys unused
    lines.push(`  const v${call} = t("${def.ns}.${def.path.join(".")}"${paramsFor(def.kind)});`);
  }
  if (index % 20 === 0) lines.push(`  const bad = t("${ns}.does.not.exist${index}");`);
  if (index % 9 === 0) lines.push(`  const dyn = t(\`${ns}.section2.\${name}\`);`);
  if (tsx) {
    lines.push("  return (", `    <section data-id="${index}">`, "      <h1>{v0}</h1>");
    if (index % 10 === 0) lines.push(`      <p>Hardcoded text in component ${index}</p>`);
    lines.push("      <button onClick={() => count + 1}>{v1}</button>", "    </section>", "  );");
  } else {
    lines.push('  return [v0, v1, count].join(" ");');
  }
  lines.push("}");
  for (let line = 0; line < padding; line++) {
    lines.push(
      `export const value${index}_${line} = (input: number): number => input * ${line} + ${index};`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Write a synthetic project into `root` (which should be empty). */
export function generateProject(root: string, options: ProjectOptions): void {
  const random = mulberry32(options.seed ?? 0x9e_37_79_b9);
  const write = writer(root);
  const defs = keyDefinitions(random, options);
  writeErrors(write, options);
  writeCatalogs(random, write, defs, options);
  for (let index = 0; index < options.files; index++) {
    write(
      `src/f${index % 20}/file${index}.${index % 3 === 0 ? "ts" : "tsx"}`,
      sourceFile(random, defs, index, options.padding ?? 30),
    );
  }
  const config = {
    defaultLocale: options.locales[0] ?? "en",
    locales: options.locales,
    syntax: "icu",
    catalogs: ["locales/**/*.{json,ts}"],
    include: ["src/**/*.{ts,tsx}"],
    ...(options.codes > 0 ? { errors: { registry: "errors.registry.json" } } : {}),
    ...(options.workers === undefined ? {} : { workers: options.workers }),
  };
  write("typedintl.config.json", `${JSON.stringify(config, null, 2)}\n`);
}

/** Locales of the generated workspaces: twelve, as in a large production app. */
export const TWELVE_LOCALES = [
  "en",
  "th",
  "ja",
  "ko",
  "zh-CN",
  "zh-TW",
  "vi",
  "id",
  "ms",
  "fr",
  "de",
  "es",
] as const;

/**
 * A pnpm workspace in `root`: `packages/p<i>` generated projects (each with a `package.json`), and
 * a `pnpm-workspace.yaml` listing them. Returns the package directories, relative to `root`.
 */
export function generateWorkspace(
  root: string,
  packages: number,
  options: Omit<ProjectOptions, "seed">,
): string[] {
  const write = writer(root);
  write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  write("package.json", `${JSON.stringify({ name: "workspace", private: true })}\n`);
  return Array.from({ length: packages }, (_, index) => {
    const dir = `packages/p${index}`;
    generateProject(path.join(root, dir), { ...options, seed: 1000 + index });
    write(`${dir}/package.json`, `${JSON.stringify({ name: `p${index}` })}\n`);
    return dir;
  });
}
