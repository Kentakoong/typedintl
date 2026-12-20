/**
 * `typedintl check` follows keys built from variables by their TypeScript types: on disk, with
 * the project's own compiler (TypeScript 7's native API, and the compiler API of TypeScript 6 and 5),
 * in the tsconfig shapes of a Vite app (build and dev), its Vitest files, a Next.js app, a Node
 * service and a workspace.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkProject } from "../../src/check/checker.js";
import { checkWorkspace } from "../../src/check/workspace.js";
import { loadCliConfig } from "../../src/project/config.js";
import type { CliConfigInput } from "../../src/project/config.js";
import { createDiskSourceProvider } from "../../src/project/source-provider.js";
import type { Diagnostic } from "../../src/types.js";

const require = createRequire(import.meta.url);
const COMPILERS = [
  { name: "TypeScript 7", module: "typescript" },
  { name: "TypeScript 6", module: "typescript-6.0" },
  { name: "TypeScript 5", module: "typescript-5.9" },
] as const;

/** Files by path, each a list of lines. */
type Tree = Record<string, readonly string[]>;

const json = (value: unknown): string[] => [JSON.stringify(value, null, 2)];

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
};

/** A typed `t` with no package to install: the keys are the leaves of the catalog. */
const I18N = [
  'import en from "../locales/en.json";',
  "",
  "type Leaves<T, P extends string = ''> = {",
  "  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;",
  "}[keyof T & string];",
  "export type MessageKey = Leaves<typeof en>;",
  "export declare function useTranslations(): (key: MessageKey) => string;",
];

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
  `import { FEATURES, SIZE_OPTIONS, type Status } from "${constants}";`,
  `import { useTranslations, type MessageKey } from "${i18n}";`,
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
  "): string[] {",
  "  const t = useTranslations();",
  "  const pass = <K extends MessageKey>(key: K): string => t(key);",
  "  return [",
  "    t(`status.${status}`),", // a union in a template
  "    ...FEATURES.map((feature) => t(feature.titleKey)),", // a property of a const object
  "    t(`${messageKey}.body`),", // a template that starts with the variable
  "    t(`nav.${nav}`),", // keyof on a const object
  "    t(SIZE_OPTIONS[size]),", // indexed access
  "    t(stepKey(name.length > 0)),", // a function's return type
  "    t(`free.${name}` as MessageKey),", // unbounded: a prefix, as before
  "    t(anyKey),", // every key: a dynamic key, as before
  "    pass(anyKey),",
  "  ];",
  "}",
];

const CONFIG: CliConfigInput = {
  locales: ["en"],
  catalogs: "locales/{locale}.json",
  include: ["src/**/*.{ts,tsx}"],
};

const BASE_OPTIONS = { strict: true, noEmit: true, skipLibCheck: true, resolveJsonModule: true };

const project = (tsconfig: Tree, source: Tree): Tree => ({
  "package.json": json({ name: "key-types-app", private: true, type: "module" }),
  "locales/en.json": json(EN),
  "typedintl.config.json": json(CONFIG),
  "src/i18n.ts": I18N,
  "src/constants.ts": CONSTANTS,
  ...tsconfig,
  ...source,
});

/** The project kinds: what differs for the type reader is the tsconfig and how modules resolve. */
const MODES: Record<string, Tree> = {
  // `tsc -b && vite build` and `vite dev`: a solution tsconfig, the app's files in a referenced one.
  vite: project(
    {
      "tsconfig.json": json({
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
  "apps/web/locales/en.json": json({ plan: { free: "Free", pro: "Pro", team: "Team" } }),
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
  "apps/admin/locales/en.json": json({ role: { owner: "Owner", member: "Member" } }),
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
      paths: { "@typedintl/core": ["./stubs/core.ts"] },
    },
    include: ["src", "stubs"],
  }),
  "typedintl.config.json": json({
    locales: ["en"],
    catalogs: "src/locales/{namespace}/{locale}.ts",
    include: ["src/**/*.ts"],
  }),
  // The project has no packages installed: this keeps the words' literal types, as the real one does.
  "stubs/core.ts": ["export const defineMessages = <const T>(messages: T): T => messages;"],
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
    "type Leaves<T, P extends string = ''> = {",
    "  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;",
    "}[keyof T & string];",
    "export type KeyOf<N> = Leaves<N>;",
    "export type Translator<N> = (key: KeyOf<N>) => string;",
    "export declare function useTranslations<N>(namespace: N): Translator<N>;",
    "export declare function getTranslations<N>(namespace: N): Promise<Translator<N>>;",
  ],
  "src/app.ts": [
    'import home from "#locales/home";',
    'import { getTranslations, useTranslations, type KeyOf } from "./i18n";',
    "",
    "const FEATURES = [",
    '  { titleKey: "features.search.title" },',
    '  { titleKey: "features.share.title" },',
    "] as const;",
    "",
    "export function client(",
    '  status: "active" | "inactive",',
    '  key: "nav.home" | "nav.about",',
    "  anyKey: KeyOf<typeof home>,",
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
  "warning:unused-key:errors.notFound",
  "warning:unused-key:features.legacy.title",
  "warning:unused-key:features.search.body",
  "warning:unused-key:features.search.title",
  "warning:unused-key:features.share.body",
  "warning:unused-key:features.share.title",
  "warning:unused-key:options.large",
  "warning:unused-key:options.small",
  "warning:unused-key:steps.one",
  "warning:unused-key:steps.two",
];

describe.each(COMPILERS)("keys built from variables, read with $name", ({ name, module }) => {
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
    const result = await checkProject(
      sources,
      { ...config, ...overrides },
      {
        onDebug: (message) => {
          debug.push(message);
        },
      },
    );
    return { result, debug };
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "typedintl-key-types-")));
    // The projects resolve this compiler as their own `typescript`.
    mkdirSync(path.join(root, "node_modules"));
    symlinkSync(
      path.dirname(require.resolve(`${module}/package.json`)),
      path.join(root, "node_modules/typescript"),
      "junction",
    );
    for (const [mode, tree] of Object.entries(MODES)) write(mode, tree);
    write("broken", { ...MODES["vitest"], ...EXTRAS });
    write("workspace", WORKSPACE);
    write("namespaces", NAMESPACES);
    write("namespace-bug", { ...NAMESPACES, ...NAMESPACE_BUG });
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
    const { result, debug } = await check("node", { keyTypes: false });
    expect(summary(result.diagnostics)).toEqual(UNTYPED);
    expect(debug.join("\n")).not.toContain("Key types");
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
    ]);
  });

  it("reports a key the types allow and the catalog lacks, as an error", async () => {
    const { result } = await check("broken");
    const undefinedKeys = result.diagnostics.filter((d) => d.rule === "undefined-key");
    expect(undefinedKeys).toMatchObject([
      { severity: "error", key: "nav.missing", file: "src/broken.ts", line: 6 },
    ]);
    expect(undefinedKeys[0]?.message).toContain("the type of the key argument allows it");
    // Without the types the same project has no error: `nav.` is a prefix.
    const untyped = await check("broken", { keyTypes: false });
    expect(untyped.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("reads a named tsconfig (`tsconfig`), and falls back when it is missing", async () => {
    const named = await check("vite", { tsconfig: "tsconfig.app.json" });
    expect(summary(named.result.diagnostics)).toEqual(TYPED);
    const missing = await check("vite", { tsconfig: "tsconfig.none.json" });
    expect(summary(missing.result.diagnostics)).toEqual(UNTYPED);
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

  it("reports a key of a namespace the types allow and its words lack", async () => {
    const { result } = await check("namespace-bug");
    expect(result.diagnostics.filter((d) => d.severity === "error")).toMatchObject([
      { rule: "undefined-key", key: "home.nav.missing", file: "src/broken.ts", line: 7 },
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
});
