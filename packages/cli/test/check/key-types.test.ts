/**
 * `typedintl check` follows keys built from variables by their TypeScript types: on disk, with
 * the project's own compiler (TypeScript 7's native API, and the compiler API of TypeScript 6 and 5),
 * in the tsconfig shapes of a Vite app (build and dev), its Vitest files, a Next.js app, a Node
 * service and a workspace.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { createKeyTypeSession, prepareKeyTypes } from "../../src/check/key-types.js";
import { checkWorkspace, checkWorkspaceRun } from "../../src/check/workspace.js";
import { loadCliConfig, type CliConfigInput } from "../../src/project/config.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";

type Diagnostic = Awaited<ReturnType<typeof checkProject>>["diagnostics"][number];

const require = createRequire(import.meta.url);
const COMPILERS = [
  { name: "TypeScript 7", module: "typescript" },
  { name: "TypeScript 6", module: "typescript-6.0" },
  { name: "TypeScript 5", module: "typescript-5.9" },
] as const;

/** Files by path, each a list of lines. */
type Tree = Record<string, readonly string[]>;

const json = (value: unknown): string[] => [JSON.stringify(value, null, 2)];
/** A catalog module of `words`. */
const catalog = (words: unknown): string[] => [
  `export default ${JSON.stringify(words, null, 2)} as const;`,
];

const EN = {
  status: { active: "Active", inactive: "Inactive", archived: "Archived" },
  features: {
    search: { title: "Search", body: "Find things" },
    share: { title: "Share", body: "Send things" },
    legacy: { title: "Old" },
  },
  options: { small: "Small", large: "Large" },
  nav: { home: "Home", about: "About" },
  steps: { one: "One", two: "Two" },
  errors: { notFound: "Not found" },
  free: { a: "A", b: "B" },
  pick: { first: "First", second: "Second" },
  tone: { warm: "Warm", cool: "Cool", flat: "Flat" },
};

/** The catalog's types, for the real translator of `@typedintl/core`. */
const I18N = [
  'import type { LeafPaths } from "@typedintl/core";',
  'import type en from "../locales/en.js";',
  "",
  "export type Catalog = typeof en;",
  "export type MessageKey = LeafPaths<Catalog>;",
];

/** A type no file imports: a global one, from a file that is not a declaration file. */
const GLOBALS = ["declare global {", '  type Tone = "warm" | "cool";', "}", "export {};"];

const CONSTANTS = [
  "export const FEATURES = [",
  '  { id: "search", titleKey: "features.search.title" },',
  '  { id: "share", titleKey: "features.share.title" },',
  "] as const;",
  'export const SIZE_OPTIONS = { small: "options.small", large: "options.large" } as const;',
  'export type Status = "active" | "inactive";',
];

/** Each form of key the types resolve, and the ones they cannot. */
const appSource = (constants: string, i18n: string): string[] => [
  'import { useTranslations } from "@typedintl/core/providers/react";',
  `import { FEATURES, SIZE_OPTIONS, type Status } from "${constants}";`,
  `import type { Catalog, MessageKey } from "${i18n}";`,
  "",
  "const NAV = { home: 1, about: 2 } as const;",
  "const stepKey = (first: boolean) => (first ? ('steps.one' as const) : ('steps.two' as const));",
  "",
  "export function labels(",
  "  status: Status,",
  '  messageKey: "features.search" | "features.share",',
  "  nav: keyof typeof NAV,",
  "  size: keyof typeof SIZE_OPTIONS,",
  "  name: string,",
  "  anyKey: MessageKey,",
  '  which: "pick.first" | "pick.second",',
  "  tone: Tone,",
  "): string[] {",
  "  const t = useTranslations<Catalog>();",
  "  const pass = <K extends MessageKey>(key: K): string => t(key);",
  "  return [",
  "    t(`status.${status}`),", // a union in a template
  "    ...FEATURES.map((feature) => t(feature.titleKey)),", // a property of a const object
  "    t(`${messageKey}.body`),", // a template that starts with the variable
  "    t(`nav.${nav}`),", // keyof on a const object
  "    t(SIZE_OPTIONS[size]),", // indexed access
  "    t(stepKey(name.length > 0)),", // a function's return type
  "    t(which),", // a variable that is a union of keys
  "    t(`tone.${tone}`),", // a global type, declared in a file nothing imports
  "    t(`free.${name}` as MessageKey),", // unbounded: a prefix, as before
  "    t(anyKey),", // every key: a dynamic key, as before
  "    pass(anyKey),",
  "  ];",
  "}",
];

const CONFIG: CliConfigInput = {
  locales: ["en"],
  catalogs: "locales/{locale}.ts",
  include: ["src/**/*.{ts,tsx}"],
};

const BASE_OPTIONS = { strict: true, noEmit: true, skipLibCheck: true, resolveJsonModule: true };

const project = (tsconfig: Tree, source: Tree): Tree => ({
  "package.json": json({ name: "key-types-app", private: true, type: "module" }),
  "locales/en.ts": catalog(EN),
  "typedintl.config.json": json(CONFIG),
  "src/i18n.ts": I18N,
  "src/constants.ts": CONSTANTS,
  "src/globals.ts": GLOBALS,
  ...tsconfig,
  ...source,
});

/** The project kinds: what differs for the type reader is the tsconfig and how modules resolve. */
const MODES: Record<string, Tree> = {
  // `tsc -b && vite build` and `vite dev`: a solution tsconfig, the app's files in a referenced one.
  vite: project(
    {
      "tsconfig.json": json({
        // Strings a comment stripper must leave alone.
        $schema: "https://json.schemastore.org/tsconfig",
        exclude: ["**/dist/**", "src/**/*.gen.ts"],
        files: [],
        references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }],
      }),
      "tsconfig.app.json": [
        "{",
        "  // The Vite template writes comments and trailing commas here.",
        '  "compilerOptions": {',
        '    "strict": true, "noEmit": true, "skipLibCheck": true, "resolveJsonModule": true,',
        '    "target": "es2023", "module": "esnext", "moduleResolution": "bundler", "jsx": "react-jsx",',
        "  },",
        '  "include": ["src"],',
        "}",
      ],
      "tsconfig.node.json": json({
        compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
        include: ["vite.config.ts"],
      }),
      "vite.config.ts": ["export default {};"],
    },
    { "src/app.tsx": appSource("./constants", "./i18n") },
  ),
  // A Vitest file: keys read in a test count like any other.
  vitest: project(
    {
      "tsconfig.json": json({
        compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
        include: ["src"],
      }),
    },
    { "src/app.test.ts": appSource("./constants", "./i18n") },
  ),
  // Next.js: `jsx: preserve`, the `@/` alias, the `next` language service plugin.
  next: project(
    {
      "tsconfig.json": json({
        compilerOptions: {
          ...BASE_OPTIONS,
          module: "esnext",
          moduleResolution: "bundler",
          jsx: "preserve",
          incremental: true,
          plugins: [{ name: "next" }],
          paths: { "@/*": ["./src/*"] },
        },
        include: ["**/*.ts", "**/*.tsx"],
        exclude: ["node_modules"],
      }),
    },
    { "src/app/page.tsx": appSource("@/constants", "@/i18n") },
  ),
  // Node: `nodenext`, imports with their `.js` extension.
  node: project(
    {
      "tsconfig.json": json({
        compilerOptions: { ...BASE_OPTIONS, module: "nodenext", moduleResolution: "nodenext" },
        include: ["src"],
      }),
    },
    { "src/app.ts": appSource("./constants.js", "./i18n.js") },
  ),
};

/** A key the types allow that the catalog lacks, and a prefix list from before the types. */
const EXTRAS: Tree = {
  "src/broken.ts": [
    'import { useTranslations } from "./i18n";',
    "",
    'export function broken(kind: "home" | "missing"): string {',
    "  const t = useTranslations();",
    "  // @ts-expect-error -- the bug `check` reports.",
    "  return t(`nav.${kind}`);",
    "}",
  ],
};

/** A plain tsconfig, as a Vitest or library project has. */
const PLAIN_TSCONFIG: Tree = {
  "tsconfig.json": json({
    compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
    include: ["src"],
  }),
};

/**
 * Translators handed in as a parameter or prop: their namespace is the caller's, so a key built
 * from variables is a prefix (or a dynamic key), as in 0.5.0, not a key of the root catalog.
 */
const TRANSLATOR_PARAMS: Tree = {
  "src/params.ts": [
    "type T = (key: string) => string;",
    "",
    'export function plain(t: T, c: "red" | "blue"): string {',
    "  return t(`color.${c}`);",
    "}",
    "",
    'export function Actions({ t, kind }: { t: T; kind: "add" | "remove" }): string {',
    "  return t(`${kind}`);",
    "}",
    "",
    'export function Row(props: { t: T; kind: "add" | "remove" }): string {',
    "  return props.t(props.kind);",
    "}",
    "",
    'export function Item(props: { t: T; kind: "add" | "remove" }): string {',
    "  const { t, kind } = props;",
    "  return t(kind);",
    "}",
    "",
    "export class Labels {",
    "  readonly t: T;",
    "  constructor(t: T) {",
    "    this.t = t;",
    "  }",
    '  label(kind: "add" | "remove"): string {',
    "    return this.t(kind);",
    "  }",
    "}",
    "",
    "export class Fields {",
    "  constructor(readonly t: T) {}",
    '  readonly kind: "add" | "remove" = "add";',
    "  readonly label = this.t(this.kind);",
    "}",
    "",
    "declare function useScoped(): { t: T };",
    "declare function createIntl(options: object): { t: T };",
    "",
    'export function NotOurs(kind: "add" | "remove"): string {',
    "  const intl = createIntl({});",
    "  return intl.t(kind);",
    "}",
    "",
    'export function Scoped(kind: "add" | "remove"): string {',
    "  const { t } = useScoped();",
    "  return t(kind);",
    "}",
  ],
};

/**
 * The `t` of an imported object or of a module-level one is the app's root translator, so its keys
 * are read by type: a key its types allow and the catalog lacks is an error.
 */
const MODULE_TRANSLATORS: Tree = {
  "src/intl.ts": [
    'import type { MessageKey } from "./i18n";',
    "",
    "export const intl = { t: (key: MessageKey): string => key };",
  ],
  "src/objects.ts": [
    'import { intl } from "./intl";',
    'import type { MessageKey } from "./i18n";',
    "",
    "const local = { t: (key: MessageKey): string => key };",
    "",
    'export function imported(kind: "home" | "missing"): string {',
    "  // @ts-expect-error -- the bug `check` reports.",
    "  return intl.t(`nav.${kind}`);",
    "}",
    "",
    'export function moduleLevel(kind: "home" | "gone"): string {',
    "  // @ts-expect-error -- the bug `check` reports.",
    "  return local.t(`nav.${kind}`);",
    "}",
    "",
    'export function destructured(kind: "about" | "lost"): string {',
    "  const { t } = intl;",
    "  // @ts-expect-error -- the bug `check` reports.",
    "  return t(`nav.${kind}`);",
    "}",
  ],
  // A local file that re-exports typedintl's factories.
  "src/intl-factories.ts": [
    "export declare function createIntl(options: object): { t: (key: string) => string };",
    "export declare function defineI18n(options: object): { intl: { t: (key: string) => string } };",
  ],
  // What a factory made, imported from another module, and a factory read off a namespace import.
  "src/app-i18n.ts": [
    'import { defineI18n } from "./intl-factories";',
    "",
    "export const i18n = defineI18n({});",
  ],
  "src/imported.ts": [
    'import { i18n } from "./app-i18n";',
    'import * as core from "@typedintl/core";',
    "",
    'export function fromImport(kind: "home" | "west"): string {',
    "  const { intl } = i18n;",
    "  const app = i18n.intl;",
    "  return [intl.t(`nav.${kind}`), app.t(`nav.${kind}`)].join();",
    "}",
    "",
    'export function fromNamespace(kind: "about" | "east"): string {',
    "  const intl = core.createIntl({});",
    "  return intl.t(`nav.${kind}`);",
    "}",
  ],
  // Nothing is handed in at the top of a module, and typedintl's factories make root translators.
  "src/factories.ts": [
    'import { createIntl, defineI18n as makeI18n } from "./intl-factories";',
    "",
    "export const { t } = createIntl({});",
    "const shared = makeI18n({});",
    "",
    'export function topLevel(kind: "home" | "away"): string {',
    "  return t(`nav.${kind}`);",
    "}",
    "",
    'export function created(kind: "about" | "far"): string {',
    "  const intl = createIntl({});",
    "  return intl.t(`nav.${kind}`);",
    "}",
    "",
    'export function defined(kind: "home" | "near"): string {',
    "  const i18n = makeI18n({});",
    "  const { intl } = i18n;",
    "  return [i18n.intl.t(`nav.${kind}`), intl.t(`nav.${kind}`)].join();",
    "}",
    "",
    'export function moduleFactory(kind: "about" | "beyond"): string {',
    "  const { intl } = shared;",
    "  return intl.t(`nav.${kind}`);",
    "}",
  ],
};

/** `typedintl-ignore-next-line` above a key the types allow and the catalog lacks. */
const SUPPRESSED: Tree = {
  "src/suppressed.ts": [
    'import { useTranslations } from "./i18n";',
    "",
    'export function added(kind: "home" | "missing"): string {',
    "  const t = useTranslations();",
    "  // typedintl-ignore-next-line -- nav.missing comes from the server",
    "  return t(",
    "    `nav.${kind}`,",
    "  );",
    "}",
    "",
    'export function resolved(kind: "home" | "about"): string {',
    "  const t = useTranslations();",
    "  // typedintl-ignore-next-line -- every key now exists",
    "  return t(`nav.${kind}`);",
    "}",
    "",
    'export function keyLine(kind: "home" | "lost"): string {',
    "  const t = useTranslations();",
    "  return t(",
    "    // typedintl-ignore-next-line -- nav.lost comes from the server",
    "    `nav.${kind}`,",
    "  );",
    "}",
  ],
};

/**
 * A key built from variables and asserted to the key type (`as`, `<T>`, `satisfies`): the code
 * says it is a key, so one the catalog lacks is no error, as in 0.5.0.
 */
const ASSERTED: Tree = {
  "src/asserted.ts": [
    'import { useTranslations } from "./i18n";',
    'import type { MessageKey } from "./i18n";',
    "",
    'export function asserted(kind: "home" | "gone", key: "nav.home" | "nav.lost"): string[] {',
    "  const t = useTranslations();",
    "  return [",
    "    t(`nav.${kind}` as MessageKey),",
    "    t(<MessageKey>(`nav.${kind}`)),",
    "    t(`nav.${kind}` satisfies MessageKey),",
    "    t(key as MessageKey),",
    "  ];",
    "}",
    "",
    "export function untyped(name: string): string {",
    "  const t = useTranslations();",
    "  return t(`${name}` as MessageKey);",
    "}",
    "",
    'export function plain(kind: "home" | "away"): string {',
    "  const t = useTranslations();",
    "  return t(`nav.${kind}`);",
    "}",
    "",
    'export function broad(kind: "home" | "gone"): string[] {',
    "  const t = useTranslations();",
    "  return [",
    "    t(`nav.${kind}` as const),",
    "    t(`nav.${kind}` as any),",
    "    t(`nav.${kind}` as unknown as string),",
    "    t(`nav.${kind}` as MessageKey as string),",
    "    t(`nav.${kind}` as string as MessageKey),",
    "  ];",
    "}",
  ],
};

/** `apps/web` reads a union another package exports; each has its own tsconfig. */
const WORKSPACE: Tree = {
  "package.json": json({ name: "key-types-workspace", private: true }),
  "pnpm-workspace.yaml": ["packages:", '  - "apps/*"', '  - "packages/*"'],
  "packages/kinds/package.json": json({ name: "@kt/kinds", private: true, type: "module" }),
  "packages/kinds/src/index.ts": ['export type Plan = "free" | "pro";'],
  "packages/kinds/tsconfig.json": json({
    compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
    include: ["src"],
  }),
  "apps/web/package.json": json({ name: "@kt/web", private: true, type: "module" }),
  "apps/web/tsconfig.json": json({
    compilerOptions: {
      ...BASE_OPTIONS,
      module: "esnext",
      moduleResolution: "bundler",
      paths: { "@kt/kinds": ["../../packages/kinds/src/index.ts"] },
    },
    include: ["src"],
  }),
  "apps/web/typedintl.config.json": json({ ...CONFIG, include: ["src/**/*.ts"] }),
  "apps/web/locales/en.ts": catalog({ plan: { free: "Free", pro: "Pro", team: "Team" } }),
  "apps/web/src/plan.ts": [
    'import type { Plan } from "@kt/kinds";',
    "",
    "declare function useTranslations(): (key: string) => string;",
    "",
    "export function planName(plan: Plan): string {",
    "  const t = useTranslations();",
    "  return t(`plan.${plan}`);",
    "}",
  ],
  "apps/admin/package.json": json({ name: "@kt/admin", private: true, type: "module" }),
  "apps/admin/tsconfig.json": json({
    compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
    include: ["src"],
  }),
  "apps/admin/typedintl.config.json": json({ ...CONFIG, include: ["src/**/*.ts"] }),
  "apps/admin/locales/en.ts": catalog({ role: { owner: "Owner", member: "Member" } }),
  "apps/admin/src/role.ts": [
    "declare function useTranslations(): (key: string) => string;",
    "",
    'const ROLE_KEYS = { owner: "role.owner", member: "role.member" } as const;',
    "export function roleName(role: keyof typeof ROLE_KEYS): string {",
    "  const t = useTranslations();",
    "  return t(ROLE_KEYS[role]);",
    "}",
  ],
};

/** A package with a union of keys in a template, under `dir`, its catalog one key wider. */
const unionPackage = (
  dir: string,
  prefix: string,
  keys: readonly string[],
  extra: string,
): Tree => ({
  [`${dir}/package.json`]: json({
    name: `@kt/${path.basename(dir)}`,
    private: true,
    type: "module",
  }),
  [`${dir}/typedintl.config.json`]: json({ ...CONFIG, include: ["src/**/*.ts"] }),
  [`${dir}/locales/en.ts`]: catalog({
    [prefix]: Object.fromEntries([...keys, extra].map((key) => [key, key])),
  }),
  [`${dir}/src/${prefix}.ts`]: [
    "declare function useTranslations(): (key: string) => string;",
    "",
    `export function label(value: ${keys.map((key) => `"${key}"`).join(" | ")}): string {`,
    "  const t = useTranslations();",
    `  return t(\`${prefix}.\${value}\`);`,
    "}",
  ],
});

/**
 * {@link WORKSPACE} and three more packages: `apps/docs` with its own tsconfig, and two that share
 * the workspace's root tsconfig. The run opens every project at its start.
 */
const WORKSPACE_MANY: Tree = {
  ...WORKSPACE,
  ...unionPackage("apps/docs", "page", ["intro", "guide"], "faq"),
  "apps/docs/tsconfig.json": json({ compilerOptions: BASE_OPTIONS, include: ["src"] }),
  ...unionPackage("apps/shared-a", "color", ["red", "blue"], "green"),
  ...unionPackage("apps/shared-b", "size", ["small", "large"], "medium"),
  "tsconfig.json": json({
    compilerOptions: BASE_OPTIONS,
    include: ["apps/shared-a/src", "apps/shared-b/src"],
  }),
};

/** A project with namespace modules: the keys of a translator are those of its namespace. */
const NAMESPACES: Tree = {
  "package.json": json({
    name: "key-types-namespaces",
    private: true,
    type: "module",
    imports: { "#locales/*": "./src/locales/*/en.ts" },
  }),
  "tsconfig.json": json({
    compilerOptions: {
      ...BASE_OPTIONS,
      module: "esnext",
      moduleResolution: "bundler",
      allowImportingTsExtensions: true,
    },
    include: ["src"],
  }),
  "typedintl.config.json": json({
    locales: ["en"],
    catalogs: "src/locales/{namespace}/{locale}.ts",
    include: ["src/**/*.ts"],
  }),
  "src/locales/home/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    "export default defineMessages({",
    '  plain: "Plain",',
    '  status: { active: "Active", inactive: "Inactive", archived: "Archived" },',
    '  nav: { home: "Home", about: "About" },',
    '  features: { search: { title: "Search" }, share: { title: "Share" } },',
    "});",
  ],
  "src/i18n.ts": [
    'import { defineI18n } from "@typedintl/core";',
    'import { namespaces } from "@typedintl/core/namespace";',
    'import { createNextIntl } from "@typedintl/core/providers/next";',
    "",
    "export const i18n = defineI18n({",
    '  config: { locales: ["en"], defaultLocale: "en" },',
    "  load: namespaces(),",
    "});",
    "export const { getTranslations, useTranslations } = createNextIntl(i18n);",
  ],
  "src/app.ts": [
    'import home from "#locales/home";',
    'import type { LeafPaths, TranslationOf } from "@typedintl/core";',
    'import { getTranslations, useTranslations } from "./i18n";',
    "",
    "const FEATURES = [",
    '  { titleKey: "features.search.title" },',
    '  { titleKey: "features.share.title" },',
    "] as const;",
    "",
    "export function client(",
    '  status: "active" | "inactive",',
    '  key: "nav.home" | "nav.about",',
    "  anyKey: LeafPaths<TranslationOf<typeof home>>,",
    "): string[] {",
    "  const t = useTranslations(home);",
    "  return [",
    '    t("plain"),',
    "    t(`status.${status}`),", // a template key on a namespace
    "    t(key),", // a namespace translator passed a union key
    "    t(anyKey),", // every key of the namespace: a dynamic key
    "  ];",
    "}",
    "",
    "export async function server(): Promise<string[]> {",
    "  const t = await getTranslations(home);",
    "  return FEATURES.map((feature) => t(feature.titleKey));",
    "}",
  ],
};

/**
 * Unions the code lists itself that hold every key of their translator: a const array's items, a
 * union of literals, a key built from two unions that `t.has` narrows to the keys that exist. Each
 * names its keys, so they are read; a type derived from the words, or a runtime string `t.has`
 * narrows, still reads no key in particular.
 */
const KEY_LISTS: Tree = {
  "src/locales/tour/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    "export default defineMessages({",
    '  script: { intro: "Intro", outro: "Outro" },',
    '  notes: { search: { fast: "Fast" }, share: { slow: "Slow" } },',
    "});",
  ],
  "src/locales/brief/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ first: "First", second: "Second" });',
  ],
  "src/locales/words/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    'export default defineMessages({ one: "One", two: "Two" });',
  ],
  "src/lists.ts": [
    'import brief from "#locales/brief";',
    'import tour from "#locales/tour";',
    'import words from "#locales/words";',
    'import type { LeafPaths, TranslationOf } from "@typedintl/core";',
    'import { useTranslations } from "./i18n";',
    "",
    'const SCRIPT_KEYS = ["intro", "outro"] as const;',
    "type ScriptKey = (typeof SCRIPT_KEYS)[number];",
    // Computed by a generic: listed only as the set `t.has` narrows.
    'type Competitor = Exclude<"search" | "share" | "gone", "gone">;',
    'type Feature = "fast" | "slow";',
    "",
    "export function useScriptText(): (key: ScriptKey) => string {",
    '  const t = useTranslations(tour, "script");',
    "  return (key: ScriptKey) => t(key);", // every key of the prefix, from a const array
    "}",
    "",
    "export function note(competitor: Competitor, feature: Feature): string | null {",
    '  const t = useTranslations(tour, "notes");',
    "  const key: `${Competitor}.${Feature}` = `${competitor}.${feature}`;",
    "  return t.has(key) ? t(key) : null;", // narrowed to the two keys that exist: every key
    "}",
    "",
    'export function briefs(key: "first" | "second"): string[] {',
    "  const t = useTranslations(brief);",
    '  return [t(key), ...(["first", "second"] as const).map((item) => t(item))];',
    "}",
    "",
    "export function derived(key: LeafPaths<TranslationOf<typeof words>>, raw: string): string[] {",
    "  const t = useTranslations(words);",
    '  return [t(key), t.has(raw) ? t(raw) : ""];', // derived from the words, a runtime string
    "}",
    "",
    "type WordKey = LeafPaths<TranslationOf<typeof words>>;",
    "",
    "export function Label({ k }: { k: WordKey }): string {",
    "  return useTranslations(words)(k);", // a prop of a type derived from the words
    "}",
    "",
    "export function Caption(props: { k: WordKey }): string {",
    "  return useTranslations(words)(props.k);",
    "}",
    "",
    "export function maybe(k?: WordKey): string {",
    '  return k === undefined ? "" : useTranslations(words)(k);', // narrowed from `undefined` only
    "}",
  ],
};

/**
 * Keys typed by the words themselves, each reached another way (a call, an item, a callback, a
 * narrowing, a destructured binding): none lists a key, so each stays dynamic and the words stay
 * unused.
 */
const KEY_DERIVED: Tree = {
  "src/locales/derived/en.ts": [
    'import { defineMessages } from "@typedintl/core";',
    "",
    "",
    'export const words = { x: "X", y: "Y" };',
    "",
    "export default defineMessages(words);",
  ],
  "src/derived.ts": [
    'import derived, { words } from "#locales/derived";',
    'import type { LeafPaths, TranslationOf } from "@typedintl/core";',
    'import { useTranslations } from "./i18n";',
    "",
    "type Key = LeafPaths<TranslationOf<typeof derived>>;",
    "type Own = keyof typeof derived;",
    "type Written = keyof typeof words;",
    "declare function pickKey(): Key;",
    "declare function source(): { k: Key };",
    "declare const KEYS: Key[];",
    "declare const MAP: Record<string, Key>;",
    "declare const store: { get(): Key };",
    "",
    'export function probes(s: string, maybe: Key | ""): unknown[] {',
    "  const t = useTranslations(derived);",
    "  const picked = pickKey();",
    "  const { k } = source();",
    "  const own = (key: Own) => t(key);",
    "  const written = (key: Written) => t(key);",
    "  return [",
    "    t(pickKey()),",
    "    t(picked),",
    "    t(KEYS[0]!),",
    "    t(MAP[s]!),",
    "    KEYS.map((key) => t(key)),",
    "    t(store.get()),",
    '    maybe ? t(maybe) : "",',
    "    own,",
    "    written,",
    "    t(k),",
    "  ];",
    "}",
  ],
};

/** A key of the namespace the types allow and its words lack. */
const NAMESPACE_BUG: Tree = {
  "src/broken.ts": [
    'import home from "#locales/home";',
    'import { getTranslations } from "./i18n";',
    "",
    'export async function broken(kind: "home" | "missing"): Promise<string> {',
    "  const t = await getTranslations(home);",
    "  // @ts-expect-error -- the bug `check` reports.",
    "  return t(`nav.${kind}`);",
    "}",
  ],
};

const summary = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.severity}:${d.rule}:${d.key ?? ""}`).toSorted();

/** What every project kind reports: nothing a variable's type resolves is left. */
const TYPED = [
  // `t(anyKey)` and the `t(key)` of `pass` read no key in particular.
  "info:dynamic-key:",
  "info:dynamic-key:",
  // `status.${status}`: the types never give `archived`.
  "info:unused-dynamic-key:status.archived",
  "info:unused-dynamic-key:tone.flat",
  "warning:unused-key:errors.notFound",
  "warning:unused-key:features.legacy.title",
];

/** The same project with no types read: what 0.5.0 reports. */
const UNTYPED = [
  "info:dynamic-key:",
  "info:dynamic-key:",
  "info:dynamic-key:",
  "info:dynamic-key:",
  "info:dynamic-key:",
  "info:dynamic-key:",
  "info:dynamic-key:",
  "warning:unused-key:errors.notFound",
  "warning:unused-key:features.legacy.title",
  "warning:unused-key:features.search.body",
  "warning:unused-key:features.search.title",
  "warning:unused-key:features.share.body",
  "warning:unused-key:features.share.title",
  "warning:unused-key:options.large",
  "warning:unused-key:options.small",
  "warning:unused-key:pick.first",
  "warning:unused-key:pick.second",
  "warning:unused-key:steps.one",
  "warning:unused-key:steps.two",
];

const dynamic = (diagnostics: readonly Diagnostic[]): string =>
  diagnostics.find((d) => d.rule === "dynamic-key")?.message ?? "";

// A compiler loads in each test, slowly under coverage on a CI runner.
const TIMEOUT = 60_000;

/** The workspace's findings with each compiler: every compiler finds the same. */
const WORKSPACE_FINDINGS = new Map<string, string>();

function field(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const found: unknown = Reflect.get(value, name);
  return found;
}

/** The process of a native compiler of a key-type session, where the compiler's API keeps it. */
const compilerProcess = (compiler: unknown): unknown =>
  field(field(field(compiler, "api"), "client"), "process");

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const hasExited = (child: unknown): boolean =>
  field(child, "exitCode") !== null || field(child, "signalCode") !== null;

describe.each(COMPILERS)(
  "keys built from variables, read with $name",
  { timeout: TIMEOUT },
  ({ name, module }) => {
    let root: string;

    const write = (dir: string, tree: Tree): void => {
      for (const [file, lines] of Object.entries(tree)) {
        const full = path.join(root, dir, file);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, `${lines.join("\n")}\n`);
      }
    };

    const check = async (dir: string, overrides: Partial<CliConfigInput> = {}) => {
      const sources = createDiskSourceProvider(path.join(root, dir));
      const config = await loadCliConfig(sources);
      const debug: string[] = [];
      const notices: string[] = [];
      const result = await checkProject(
        sources,
        { ...config, ...overrides },
        {
          onDebug: (message) => {
            debug.push(message);
          },
          onNotice: (message) => {
            notices.push(message);
          },
        },
      );
      return { result, debug, notices };
    };

    beforeAll(() => {
      root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-key-types-")));
      // The projects resolve this compiler as their own `typescript`.
      mkdirSync(path.join(root, "node_modules/@typedintl"), { recursive: true });
      // And the built `@typedintl/core`, for its real translator types.
      symlinkSync(
        path.dirname(require.resolve("@typedintl/core/package.json")),
        path.join(root, "node_modules/@typedintl/core"),
        "junction",
      );
      symlinkSync(
        path.dirname(require.resolve(`${module}/package.json`)),
        path.join(root, "node_modules/typescript"),
        "junction",
      );
      for (const [mode, tree] of Object.entries(MODES)) write(mode, tree);
      write("broken", { ...MODES["vitest"], ...EXTRAS });
      write("workspace", WORKSPACE);
      write("workspace-many", WORKSPACE_MANY);
      write("namespaces", NAMESPACES);
      write("namespace-bug", { ...NAMESPACES, ...NAMESPACE_BUG });
      write("key-lists", { ...NAMESPACES, ...KEY_LISTS });
      write("key-derived", { ...NAMESPACES, ...KEY_DERIVED });
      write("translator-params", project(PLAIN_TSCONFIG, TRANSLATOR_PARAMS));
      write("module-translators", project(PLAIN_TSCONFIG, MODULE_TRANSLATORS));
      write("suppressed", project(PLAIN_TSCONFIG, SUPPRESSED));
      write("asserted", project(PLAIN_TSCONFIG, ASSERTED));
      // A tsconfig whose `include` leaves out the file with the key.
      write("outside", {
        ...project(
          {
            "tsconfig.json": json({
              compilerOptions: { ...BASE_OPTIONS, module: "esnext", moduleResolution: "bundler" },
              include: ["other"],
            }),
            "other/index.ts": ["export {};"],
          },
          EXTRAS,
        ),
      });
    });

    afterAll(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it.each(Object.keys(MODES))("resolves each form of key in a %s project", async (mode) => {
      const { result, debug } = await check(mode);
      expect(summary(result.diagnostics)).toEqual(TYPED);
      expect(debug.join("\n")).toContain(`(${name})`);
    });

    it("reports what 0.5.0 does with `keyTypes: false`, and loads no compiler", async () => {
      const { result, debug, notices } = await check("node", { keyTypes: false });
      expect(summary(result.diagnostics)).toEqual(UNTYPED);
      expect(debug.join("\n")).not.toContain("Key types");
      expect(notices).toEqual([]);
      // The hint names the types only when they were read.
      const hint = "type the variable as a union of keys";
      expect(dynamic(result.diagnostics)).not.toContain(hint);
      expect(dynamic((await check("node")).result.diagnostics)).toContain(hint);
    });

    it("keeps `dynamicPrefixes` working, and names the entries the types make redundant", async () => {
      const { result } = await check("node", {
        dynamicPrefixes: ["features.", "options.", "errors", "status."],
      });
      expect(summary(result.diagnostics)).toEqual([
        "info:dynamic-key:",
        "info:dynamic-key:",
        // Every key under `options.` is read by type; the other entries still cover a key.
        "info:redundant-dynamic-prefix:options.",
        "info:unused-dynamic-key:tone.flat",
      ]);
    });

    it("reports a key the types allow and the catalog lacks, as an error", async () => {
      const { result } = await check("broken");
      // A rule of its own, so an app can set it apart from the keys written out in calls.
      expect(result.diagnostics.filter((d) => d.severity === "error")).toMatchObject([
        { rule: "undefined-typed-key", key: "nav.missing", file: "src/broken.ts", line: 6 },
      ]);
      const scoped = await check("broken", { rules: { "undefined-typed-key": "info" } });
      expect(scoped.result.passed).toBe(true);
      // Without the types the same project has no error: `nav.` is a prefix.
      const untyped = await check("broken", { keyTypes: false });
      expect(untyped.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("reads a key through a translator parameter or prop as 0.5.0 does, not as a root key", async () => {
      const { result } = await check("translator-params");
      expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      const untyped = await check("translator-params", { keyTypes: false });
      expect(summary(result.diagnostics)).toEqual(summary(untyped.result.diagnostics));
      expect(summary(result.diagnostics)).toContain("info:dynamic-key:");
      // `props.t(…)`, `const { t } = props`, `this.t(…)`, `t` from a function that is no hook, and
      // from a `createIntl` that is not typedintl's.
      expect(result.diagnostics.filter((d) => d.rule === "dynamic-key")).toHaveLength(7);
    });

    it("reads keys by type through the `t` of an imported, module-level or factory-made object", async () => {
      const { result } = await check("module-translators");
      expect(
        result.diagnostics
          .filter((d) => d.severity === "error")
          .map((d) => `${d.rule}:${d.file}:${d.key}:${d.line}`),
      ).toEqual([
        "undefined-typed-key:src/factories.ts:nav.away:7",
        "undefined-typed-key:src/factories.ts:nav.far:12",
        "undefined-typed-key:src/factories.ts:nav.near:18",
        "undefined-typed-key:src/factories.ts:nav.near:18",
        "undefined-typed-key:src/factories.ts:nav.beyond:23",
        "undefined-typed-key:src/imported.ts:nav.west:7",
        "undefined-typed-key:src/imported.ts:nav.west:7",
        "undefined-typed-key:src/imported.ts:nav.east:12",
        "undefined-typed-key:src/objects.ts:nav.missing:8",
        "undefined-typed-key:src/objects.ts:nav.gone:13",
        "undefined-typed-key:src/objects.ts:nav.lost:19",
      ]);
    });

    it("lets typedintl-ignore-next-line silence a key the types allow and the catalog lacks", async () => {
      const { result } = await check("suppressed");
      const rules = new Set(["undefined-typed-key", "stale-suppression"]);
      // The first comment silences `nav.missing`, above the call; the third `nav.lost`, above the
      // key of a call over several lines. The second silences nothing, so it is stale.
      expect(
        result.diagnostics
          .filter((d) => rules.has(d.rule))
          .map((d) => `${d.rule}:${d.file}:${d.line}`),
      ).toEqual(["stale-suppression:src/suppressed.ts:13"]);
      expect(result.passed).toBe(true);
    });

    it("accepts a key asserted to the key type, and still reports one that is not", async () => {
      const { result } = await check("asserted");
      const rules = new Set(["undefined-typed-key", "dynamic-key"]);
      expect(
        result.diagnostics
          .filter((d) => rules.has(d.rule))
          .map((d) => `${d.severity}:${d.rule}:${d.key ?? ""}:${d.line}`),
      ).toEqual([
        // A template with nothing but a variable in it is unread whatever its assertion.
        "info:dynamic-key::16",
        // Without an assertion the types still decide.
        "error:undefined-typed-key:nav.away:21",
        // Only an assertion to the key type counts: not `as const`, `any`, `unknown` or `string`,
        // and of a chain the outermost type decides (the last line is `as string as MessageKey`).
        "error:undefined-typed-key:nav.gone:27",
        "error:undefined-typed-key:nav.gone:28",
        "error:undefined-typed-key:nav.gone:29",
        "error:undefined-typed-key:nav.gone:30",
      ]);
      // The keys the types give and the catalog has are still read.
      expect(result.diagnostics.some((d) => d.rule === "unused-key" && d.key === "nav.home")).toBe(
        false,
      );
    });

    it("reads a named tsconfig (`tsconfig`), and falls back when it is missing", async () => {
      const named = await check("vite", { tsconfig: "tsconfig.app.json" });
      expect(summary(named.result.diagnostics)).toEqual(TYPED);
      expect(named.notices).toEqual([]);
      const missing = await check("vite", { tsconfig: "tsconfig.none.json" });
      expect(summary(missing.result.diagnostics)).toEqual(
        [...UNTYPED, "warning:key-types-unread:"].toSorted(),
      );
      // Said once, whatever the verbosity: the types the config asks for were not read.
      expect(missing.notices).toHaveLength(1);
      expect(missing.notices[0]).toContain("tsconfig.none.json");
    });

    it("reads a `tsconfig` that names a directory, as the tsconfig.json in it", async () => {
      for (const tsconfig of [".", "./"]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one project, read in turn
        const { result, notices } = await check("broken", { tsconfig });
        expect(result.diagnostics.filter((d) => d.severity === "error")).toMatchObject([
          { rule: "undefined-typed-key", key: "nav.missing", file: "src/broken.ts" },
        ]);
        expect(notices).toEqual([]);
      }
    });

    it("says so when a file with a key built from variables is in no project of the tsconfig", async () => {
      const { result, notices } = await check("outside");
      const errors = result.diagnostics.filter((d) => d.severity === "error");
      // TypeScript 7 reads only the files of a project: the key stays a prefix, and the run says
      // why, once. The compiler API reads the file with the tsconfig's options.
      const native = name === "TypeScript 7";
      expect(errors).toMatchObject(
        native ? [] : [{ rule: "undefined-typed-key", key: "nav.missing" }],
      );
      expect(notices).toHaveLength(native ? 1 : 0);
      expect(notices.join("")).toContain(native ? "src/broken.ts is not in tsconfig.json" : "");
      // A notice, not a finding: a file the tsconfig leaves out fails no run.
      expect(result.diagnostics.some((d) => d.rule === "key-types-unread")).toBe(false);
    });

    it("fails under strict or failOnWarnings when the types the config asks for are not read", async () => {
      const quiet = { rules: { "unused-key": "off" } } satisfies Partial<CliConfigInput>;
      const unread = { ...quiet, tsconfig: "tsconfig.none.json" };
      const plain = await check("broken", unread);
      const unreadFindings = plain.result.diagnostics.filter((d) => d.rule === "key-types-unread");
      // One per file with a key built from variables, so `--files` keeps those of a listed file.
      expect(unreadFindings.map((d) => `${d.severity}:${d.file}:${d.line}`)).toEqual([
        "warning:src/app.test.ts:19",
        "warning:src/broken.ts:6",
      ]);
      expect(unreadFindings[0]?.message).toContain("tsconfig.none.json");
      expect(plain.result.passed).toBe(true);
      // Without types `broken` has no error and no warning: only the unread types fail it.
      const untyped = await check("broken", { ...quiet, keyTypes: false, failOnWarnings: true });
      expect(untyped.result.passed).toBe(true);
      const warned = await check("broken", { ...unread, failOnWarnings: true });
      expect(warned.result.passed).toBe(false);
      const strict = await check("broken", { ...unread, strict: true });
      expect(strict.result.diagnostics.filter((d) => d.rule === "key-types-unread")).toMatchObject([
        { severity: "error", file: "src/app.test.ts" },
        { severity: "error", file: "src/broken.ts" },
      ]);
      expect(strict.result.passed).toBe(false);
      // `--files` keeps it for a listed file with a key built from variables, and only for one.
      const { restrictToFiles } = await import("../../src/check/cli-extras.js");
      const listed = restrictToFiles(strict.result, new Set(["src/broken.ts"]), () => false);
      expect(listed.diagnostics.map((d) => d.rule)).toContain("key-types-unread");
      expect(listed.passed).toBe(false);
      const other = restrictToFiles(strict.result, new Set(["src/constants.ts"]), () => false);
      expect(other.passed).toBe(true);
    });

    it("resolves keys read through a namespace translator (useTranslations, getTranslations)", async () => {
      const { result } = await check("namespaces");
      expect(summary(result.diagnostics)).toEqual([
        // `t(anyKey)` reads no key of the namespace in particular.
        "info:dynamic-key:",
        // `status.${status}` on the namespace: the types never give `archived`.
        "info:unused-dynamic-key:home.status.archived",
      ]);
      // Without the types, the union key and the const object's keys are not followed.
      const untyped = await check("namespaces", { keyTypes: false });
      expect(summary(untyped.result.diagnostics)).toEqual([
        "info:dynamic-key:",
        "info:dynamic-key:",
        "info:dynamic-key:",
        "warning:unused-key:home.features.search.title",
        "warning:unused-key:home.features.share.title",
        "warning:unused-key:home.nav.about",
        "warning:unused-key:home.nav.home",
      ]);
    });

    it("reads a union the code lists, or `t.has` narrows, even when it holds every key", async () => {
      const { result } = await check("key-lists");
      expect(summary(result.diagnostics)).toEqual([
        // `t(anyKey)` of `namespaces`; `derived`, `Label`, `Caption` and `maybe`: a type of the
        // words, a runtime string.
        "info:dynamic-key:",
        "info:dynamic-key:",
        "info:dynamic-key:",
        "info:dynamic-key:",
        "info:dynamic-key:",
        "info:dynamic-key:",
        // `status.${status}` of `namespaces`.
        "info:unused-dynamic-key:home.status.archived",
        "warning:unused-key:words.one",
        "warning:unused-key:words.two",
      ]);
    });

    it("keeps keys typed by the words dynamic, however the code reaches them", async () => {
      const { result } = await check("key-derived");
      const own = result.diagnostics.filter(
        (d) => d.file === "src/derived.ts" || d.key?.startsWith("derived.") === true,
      );
      expect(own.map((d) => `${d.severity}:${d.rule}:${d.key ?? d.line ?? ""}`)).toEqual([
        "info:dynamic-key:18", // `(key: keyof typeof derived) => t(key)`
        "info:dynamic-key:19", // `(key: keyof typeof words) => t(key)`, a const of the catalog
        "info:dynamic-key:21", // a call to a function returning a key type of the words
        "info:dynamic-key:22", // a const holding that call
        "info:dynamic-key:23", // `KEYS[0]!` of `Key[]`
        "info:dynamic-key:24", // `MAP[s]!` of `Record<string, Key>`
        "info:dynamic-key:25", // `KEYS.map((key) => t(key))`
        "info:dynamic-key:26", // a method returning a key type of the words
        "info:dynamic-key:27", // `Key | ""` narrowed by a truthiness check
        "info:dynamic-key:30", // an untyped destructured binding
        "warning:unused-key:derived.x",
        "warning:unused-key:derived.y",
      ]);
    });

    it("reports a key of a namespace the types allow and its words lack", async () => {
      const { result } = await check("namespace-bug");
      expect(result.diagnostics.filter((d) => d.severity === "error")).toMatchObject([
        { rule: "undefined-typed-key", key: "home.nav.missing", file: "src/broken.ts", line: 7 },
      ]);
      const untyped = await check("namespace-bug", { keyTypes: false });
      expect(untyped.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("resolves keys across the packages of a workspace, each by its own tsconfig", async () => {
      const result = await checkWorkspace(createDiskSourceProvider(path.join(root, "workspace")));
      expect(result.packages.map((pkg) => pkg.dir)).toEqual(["apps/admin", "apps/web"]);
      // `Plan` comes from another package: `plan.team` is the one key it never gives.
      expect(summary(result.diagnostics)).toEqual(["info:unused-dynamic-key:plan.team"]);
    });

    it("opens every package's project before the first scan, a shared tsconfig once", async () => {
      const debug: string[] = [];
      const result = await checkWorkspace(
        createDiskSourceProvider(path.join(root, "workspace-many")),
        {
          onDebug: (message) => {
            debug.push(message);
          },
        },
      );
      expect(result.packages.map((pkg) => pkg.dir)).toEqual([
        "apps/admin",
        "apps/docs",
        "apps/shared-a",
        "apps/shared-b",
        "apps/web",
      ]);
      // The same findings as each package's check alone.
      expect(summary(result.diagnostics)).toEqual([
        "info:unused-dynamic-key:color.green",
        "info:unused-dynamic-key:page.faq",
        "info:unused-dynamic-key:plan.team",
        "info:unused-dynamic-key:size.medium",
      ]);
      const opened = debug.flatMap((message) => {
        const found = /^Key types: reading (?<file>.+) \(/u.exec(message)?.groups?.["file"];
        // Relative to the workspace, with forward slashes on Windows too.
        const relative =
          found === undefined ? undefined : path.relative(path.join(root, "workspace-many"), found);
        return relative === undefined ? [] : [relative.replaceAll("\\", "/")];
      });
      expect(opened).toEqual([
        "apps/admin/tsconfig.json",
        "apps/docs/tsconfig.json",
        "tsconfig.json",
        "apps/web/tsconfig.json",
      ]);
      const lastOpened = debug.findLastIndex((message) => message.startsWith("Key types: reading"));
      expect(debug.findIndex((message) => message.startsWith("Scanning"))).toBeGreaterThan(
        lastOpened,
      );
      const alone = await check("workspace-many/apps/shared-b");
      expect(summary(alone.result.diagnostics)).toEqual(["info:unused-dynamic-key:size.medium"]);
    });

    it("finds the same in every run and with every compiler", async () => {
      const sources = createDiskSourceProvider(path.join(root, "workspace-many"));
      // Side by side, each run with its own compilers.
      const runs = await Promise.all([1, 2, 3].map(() => checkWorkspace(sources)));
      const [first, ...others] = runs.map((run) => JSON.stringify(run.diagnostics));
      for (const other of others) expect(other).toBe(first);
      // The compilers checked before this one found the same.
      expect(first).toBe(WORKSPACE_FINDINGS.values().next().value ?? first);
      WORKSPACE_FINDINGS.set(name, first ?? "");
    });

    it("closes while the compiler starts: nothing rejects unhandled, no process is left", async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on("unhandledRejection", onUnhandled);
      try {
        const session = createKeyTypeSession();
        prepareKeyTypes(session, [
          { root: path.join(root, "workspace-many/apps/docs"), enabled: true },
          { root: path.join(root, "workspace-many/apps/admin"), enabled: true },
          { root: path.join(root, "vite"), enabled: true, tsconfig: "tsconfig.none.json" },
        ]);
        const compilers = [...session.natives.values()];
        const started = Date.now();
        // The native compiler is starting, then opening the projects: closing stops it at once.
        await session.close();
        expect(Date.now() - started).toBeLessThan(5000);
        expect(session.readers.size).toBe(0);
        expect(session.natives.size).toBe(0);
        // A request the run would still have sent, and its failure, come within a few turns.
        await wait(200);
        for (const compiler of compilers) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- each compiler's process
          expect(hasExited(compilerProcess(await compiler))).toBe(true);
        }
        expect(compilers).toHaveLength(name === "TypeScript 7" ? 1 : 0);
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it.runIf(name === "TypeScript 7")(
      "writes nothing to the compiler once it is stopped, even a request it was sending",
      async () => {
        const session = createKeyTypeSession();
        prepareKeyTypes(session, [
          { root: path.join(root, "workspace-many/apps/docs"), enabled: true },
        ]);
        const [starting] = session.natives.values();
        const compiler = await starting;
        const api = field(compiler, "api");
        const child = compilerProcess(compiler);
        const stdin = field(child, "stdin");
        // What goes to the pipe, under every wrapper of `write`.
        const send = field(stdin, "_write");
        const update = field(api, "updateSnapshot");
        if (
          typeof send !== "function" ||
          typeof update !== "function" ||
          typeof stdin !== "object" ||
          stdin === null ||
          typeof api !== "object" ||
          api === null
        ) {
          throw new TypeError("The compiler's API changed.");
        }
        // Each write that reaches the process after it was told to stop.
        const late: unknown[] = [];
        Reflect.set(stdin, "_write", (...args: unknown[]): unknown => {
          if (field(child, "killed") === true) late.push(args[0]);
          const written: unknown = Reflect.apply(send, stdin, args);
          return written;
        });
        // The run stops just as the snapshot request goes out, the API still writing it.
        let closing: Promise<void> | undefined;
        Reflect.set(api, "updateSnapshot", (...args: unknown[]): unknown => {
          const request: unknown = Reflect.apply(update, api, args);
          closing = session.close();
          return request;
        });
        await wait(200);
        await closing;
        expect(closing).toBeDefined();
        expect(late).toEqual([]);
        expect(hasExited(child)).toBe(true);
      },
    );

    it.runIf(name === "TypeScript 7")(
      "finds the compiler's process and handshake where the API keeps them",
      async () => {
        // The run stops a compiler still opening a project by its process, a private field of
        // the API: an API that moves it fails here, not by leaving processes running.
        const session = createKeyTypeSession();
        prepareKeyTypes(session, [
          { root: path.join(root, "workspace-many/apps/docs"), enabled: true },
        ]);
        const [compiler] = session.natives.values();
        const started = await compiler;
        expect(typeof field(started?.api, "ensureInitialized")).toBe("function");
        expect(typeof field(field(started?.api, "client"), "connect")).toBe("function");
        const child = compilerProcess(started);
        expect(typeof field(child, "kill")).toBe("function");
        expect(typeof field(field(child, "stdin"), "on")).toBe("function");
        expect(hasExited(child)).toBe(false);
        await session.close();
      },
    );

    it.runIf(name === "TypeScript 7")(
      "reports what it can when the compiler dies as it starts: the notice, then every finding",
      async () => {
        const childProcess: unknown = require("node:child_process");
        const spawn = field(childProcess, "spawn");
        if (
          typeof childProcess !== "object" ||
          childProcess === null ||
          typeof spawn !== "function"
        ) {
          throw new TypeError("No spawn.");
        }
        // Each compiler is killed as soon as it starts, as an out-of-memory kill would.
        Reflect.set(childProcess, "spawn", (...args: unknown[]): unknown => {
          const child: unknown = Reflect.apply(spawn, childProcess, args);
          const kill = field(child, "kill");
          if (typeof kill === "function") kill.call(child, "SIGKILL");
          return child;
        });
        syncBuiltinESMExports();
        try {
          const notices: string[] = [];
          const result = await checkWorkspace(
            createDiskSourceProvider(path.join(root, "workspace")),
            {
              onNotice: (message) => {
                notices.push(message);
              },
            },
          );
          expect(result.packages).toHaveLength(2);
          expect(notices).toHaveLength(1);
          expect(notices[0]).toContain("the TypeScript compiler exited (SIGKILL)");
          // Each package whose types were not read says so; under strict it fails the run.
          expect(result.diagnostics.filter((d) => d.rule === "key-types-unread")).toHaveLength(2);
          const strict = await checkWorkspace(
            createDiskSourceProvider(path.join(root, "workspace")),
            { configure: (config) => ({ ...config, strict: true }) },
          );
          expect(strict.passed).toBe(false);
          expect(strict.diagnostics.filter((d) => d.rule === "key-types-unread")).toMatchObject([
            { severity: "error", file: "apps/admin/src/role.ts" },
            { severity: "error", file: "apps/web/src/plan.ts" },
          ]);
        } finally {
          Reflect.set(childProcess, "spawn", spawn);
          syncBuiltinESMExports();
        }
      },
    );

    it.runIf(name === "TypeScript 7")(
      "reports what it can when the compiler dies opening the projects",
      async () => {
        const sources = createDiskSourceProvider(path.join(root, "workspace"));
        const session = createKeyTypeSession();
        prepareKeyTypes(session, [
          { root: path.join(root, "workspace/apps/admin"), enabled: true },
          { root: path.join(root, "workspace/apps/web"), enabled: true },
        ]);
        const [starting] = session.natives.values();
        const compiler = await starting;
        const api = field(compiler, "api");
        const update = field(api, "updateSnapshot");
        if (typeof update !== "function" || typeof api !== "object" || api === null) {
          throw new TypeError("The compiler's API changed.");
        }
        // The compiler is killed as it is asked for the first snapshot.
        Reflect.set(api, "updateSnapshot", (...args: unknown[]): unknown => {
          const request: unknown = Reflect.apply(update, api, args);
          const child = compilerProcess(compiler);
          const kill = field(child, "kill");
          if (typeof kill === "function") kill.call(child, "SIGKILL");
          return request;
        });
        const notices: string[] = [];
        try {
          const result = await checkWorkspaceRun(sources, {
            keyTypeSession: session,
            onNotice: (message) => {
              notices.push(message);
            },
          });
          expect(result.packages).toHaveLength(2);
          expect(notices).toEqual([
            expect.stringContaining(
              "reading them failed: the TypeScript compiler exited (SIGKILL)",
            ),
          ]);
        } finally {
          await session.close();
        }
        expect(hasExited(compilerProcess(compiler))).toBe(true);
      },
    );
  },
);
