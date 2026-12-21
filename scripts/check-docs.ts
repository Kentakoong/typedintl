// `pnpm check:docs` keeps the READMEs honest:
//
// 1. The rule list in packages/cli/README.md (between `<!-- cli-rules:start -->` and
//    `<!-- cli-rules:end -->`) is generated from RULE_DESCRIPTIONS in
//    packages/cli/src/check/formatters.ts. The check fails when it is stale; `--write` rewrites it.
// 2. Every ```ts / ```tsx fence in the root and package READMEs is type-checked against the
//    workspace sources. A fence is split into files at `// name.ts` header lines (or named by
//    `title="name.ts"` in its info string), so `import ... from "./i18n"` works across them. Skip a
//    fence with `nocheck` in its info string (```ts nocheck) or a `<!-- skip-check -->` line
//    right above it. Pass --wiki <checkout> to include wiki pages. Fences sharing group="name"
//    on a page compile together, so a walkthrough can introduce files one step at a time.
// 3. No README (examples' included) shows a retired catalog form: a language file checked with
//    `satisfies LocaleShape<...>`, or code importing a language file by its path instead of its
//    `#locales/...` name.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { ROOT, replaceBlock, syncReadmes } from "./readme-blocks.js";

const SNIPPET_READMES = ["README.md", "packages/typedintl/README.md", "packages/cli/README.md"];
const CLI_README = "packages/cli/README.md";
const OUT_DIR = resolve(ROOT, ".tmp/readme-snippets");

function fail(message: string): never {
  throw new Error(`[typedintl] check-docs: ${message}`);
}

const byText = (left: string | undefined, right: string | undefined): number =>
  (left ?? "").localeCompare(right ?? "");

// --- 1. CLI rule list -------------------------------------------------------------------------

/** `"rule-id": "Description."` entries of the RULE_DESCRIPTIONS object literal. */
function ruleDescriptions(): [string, string][] {
  const source = readFileSync(resolve(ROOT, "packages/cli/src/check/formatters.ts"), "utf8");
  const start = source.indexOf("const RULE_DESCRIPTIONS");
  const end = source.indexOf("\n};", start);
  if (start === -1 || end === -1) fail("RULE_DESCRIPTIONS not found in formatters.ts");
  const body = source.slice(source.indexOf("{", start) + 1, end);
  const entries = [...body.matchAll(/^\s*"?([a-z][a-z-]*)"?:\s*("(?:[^"\\]|\\.)*")/gmu)].map(
    ([, id, text]): [string, string] => [id ?? "", String(JSON.parse(text ?? '""'))],
  );

  // CHECK_RULE_IDS (CheckRuleId) is the source of truth; RULE_DESCRIPTIONS is typed to cover it.
  const types = readFileSync(resolve(ROOT, "packages/cli/src/types.ts"), "utf8");
  const union = /export const CHECK_RULE_IDS = \[([^\]]+)\]/u.exec(types)?.[1] ?? "";
  const ids = [...union.matchAll(/"([a-z][a-z-]*)"/gu)].map(([, id]) => id);
  const described = entries.map(([id]) => id);
  if (ids.length === 0 || ids.toSorted(byText).join() !== described.toSorted(byText).join()) {
    fail(
      `could not read the same rules from CHECK_RULE_IDS (${ids.join(", ")}) and RULE_DESCRIPTIONS ` +
        `(${described.join(", ")}): update the parser in scripts/check-docs.ts`,
    );
  }
  return entries;
}

function syncRuleList(write: boolean): string[] {
  const list = ruleDescriptions()
    .map(([id, text]) => `- \`${id}\`: ${text}`)
    .join("\n");
  return syncReadmes(
    [CLI_README],
    (content, file) => replaceBlock(content, file, "cli-rules", list),
    write,
  );
}

// --- 2. Snippet type-check --------------------------------------------------------------------

interface Fence {
  readonly readme: string;
  readonly line: number;
  readonly lang: "ts" | "tsx";
  readonly title: string | undefined;
  readonly group: string | undefined;
  readonly code: string;
}

function fencesOf(readme: string): Fence[] {
  const lines = readFileSync(resolve(ROOT, readme), "utf8").split(/\r?\n/u);
  const fences: Fence[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const open = /^```(tsx?)\b(.*)$/u.exec(lines[idx] ?? "");
    if (open === null) continue;
    const end = lines.indexOf("```", idx + 1);
    if (end === -1) fail(`${readme}:${idx + 1}: unclosed code fence`);
    const info = open[2] ?? "";
    const above = lines.slice(0, idx).findLast((line) => line.trim() !== "");
    const skipped = /\bnocheck\b/u.test(info) || above?.trim() === "<!-- skip-check -->";
    if (!skipped) {
      fences.push({
        readme,
        line: idx + 1,
        lang: open[1] === "tsx" ? "tsx" : "ts",
        group: /\bgroup="([\w-]+)"/u.exec(info)?.[1],
        title: /title="([^"]+)"/u.exec(info)?.[1],
        code: lines.slice(idx + 1, end).join("\n"),
      });
    }
    idx = end;
  }
  return fences;
}

const FILE_HEADER = /^\/\/ ([\w.$/[\]-]+\.(?:[cm]?tsx?))$/u;

/** Splits a fence into files at `// name.ts` header lines. */
function filesOf(fence: Fence): [string, string][] {
  if (fence.title !== undefined) return [[fence.title, fence.code]];
  const files: [string, string][] = [];
  let name = `snippet-${fence.line}.${fence.lang}`;
  let current: string[] = [];
  for (const line of fence.code.split("\n")) {
    const header = FILE_HEADER.exec(line);
    if (header?.[1] !== undefined) {
      if (current.some((text) => text.trim() !== "")) files.push([name, current.join("\n")]);
      name = header[1];
      current = [];
    }
    current.push(line);
  }
  files.push([name, current.join("\n")]);
  return files;
}

/**
 * Framework packages the snippets import, linked into the fixture's node_modules from the
 * workspace packages that depend on them (so their `exports` resolve as in an app).
 */
const LINKED_PACKAGES: Readonly<Record<string, string>> = {
  vite: "packages/cli/node_modules/vite",
  "@hono/node-server": "examples/node-hono/node_modules/@hono/node-server",
  hono: "examples/node-hono/node_modules/hono",
  "@typedintl-examples/api-contract": "examples/api-contract",
  "react-hook-form": "examples/react-vite/node_modules/react-hook-form",
  "@tanstack/react-router": "examples/tanstack-start/node_modules/@tanstack/react-router",
  "@tanstack/react-start": "examples/tanstack-start/node_modules/@tanstack/react-start",
  next: "packages/cli/node_modules/next",
  "@vitejs/plugin-react": "examples/react-vite/node_modules/@vitejs/plugin-react",
};

/** A path from the fixture directory, as a one-element `paths` / `files` list. */
const rel = (path: string): string[] => [`../../${path}`];

/** Workspace sources (as in tsconfig.base.json) for typedintl and the CLI. */
function snippetTsconfig(): object {
  return {
    extends: "../../tsconfig.base.json",
    compilerOptions: {
      declaration: false,
      allowImportingTsExtensions: true,
      types: ["node", "vite/client"],
      declarationMap: false,
      sourceMap: false,
      jsx: "react-jsx",
      // Snippets show one piece of an app: an unused import or local is not a mistake in them.
      noUnusedLocals: false,
      noUnusedParameters: false,
      paths: {
        "@typedintl/shared": rel("packages/shared/src/index.ts"),
        "@typedintl/core": rel("packages/typedintl/src/core/index.ts"),
        "@typedintl/core/providers/next": rel("packages/typedintl/src/providers/next/client.ts"),
        "@typedintl/core/providers/next/proxy": rel(
          "packages/typedintl/src/providers/next/proxy.ts",
        ),
        "@typedintl/core/errors/registry": rel("packages/typedintl/src/errors/registry-entry.ts"),
        "@typedintl/core/*": rel("packages/typedintl/src/*/index.ts"),
        "@typedintl/cli": rel("packages/cli/src/index.ts"),
        "@typedintl/cli/vite": rel("packages/cli/src/plugins/vite.ts"),
        "@typedintl/cli/next": rel("packages/cli/src/plugins/next.ts"),
      },
    },
    // The build-time `define` constants and runtime globals the sources declare.
    files: [
      ...rel("packages/typedintl/src/env.d.ts"),
      ...rel("packages/typedintl/src/providers/env.d.ts"),
      ...rel("packages/cli/src/env.d.ts"),
    ],
    include: ["**/*"],
    exclude: ["node_modules"],
  };
}

/** Include a local checkout of the separate GitHub wiki when requested. */
function snippetSources(): string[] {
  const index = process.argv.indexOf("--wiki");
  if (index === -1) return SNIPPET_READMES;
  const wiki = process.argv[index + 1];
  if (wiki === undefined || wiki === "" || !existsSync(resolve(wiki, "Home.md")))
    fail("--wiki needs the wiki checkout path");
  const pages = readdirSync(wiki)
    .filter((name) => name.endsWith(".md"))
    .map((name) => resolve(wiki, name));
  return [...SNIPPET_READMES, ...pages];
}

// Framework guides omit supporting files such as catalogs and generated route trees.
// Fill in only those files, leaving the wiki's code in place for the actual check.
const EXAMPLES: Readonly<Record<string, string>> = {
  "Integrating-with-React-and-Vite.md": "react-vite",
  "Integrating-with-Next.js.md": "nextjs-app-router",
  "Integrating-with-Node-Servers.md": "node-hono",
  "Integrating-with-TanStack-Start.md": "tanstack-start",
};

/**
 * A sample's namespaces are imported by name (`#locales/checkout`), through the `imports` entry of
 * its package.json: an example's own, or the one its language files imply.
 */
function writeImportsEntries(examples: ReadonlyMap<string, string>): void {
  for (const entry of readdirSync(OUT_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules") continue;
    const dir = join(OUT_DIR, entry.name);
    const example = examples.get(dir);
    let imports: unknown;
    if (example !== undefined) {
      const manifest: unknown = JSON.parse(
        readFileSync(resolve(ROOT, "examples", example, "package.json"), "utf8"),
      );
      imports =
        typeof manifest === "object" && manifest !== null
          ? Reflect.get(manifest, "imports")
          : undefined;
    } else if (existsSync(join(dir, "src/locales/en"))) {
      imports = { "#locales/*": "./src/locales/en/*.ts" };
    }
    if (imports !== undefined)
      writeFileSync(join(dir, "package.json"), JSON.stringify({ imports }));
  }
}

function checkSnippets(): number {
  rmSync(OUT_DIR, { recursive: true, force: true });
  const fences = snippetSources().flatMap((readme) => fencesOf(readme));
  const examples = new Map<string, string>();
  for (const fence of fences) {
    const example = EXAMPLES[basename(fence.readme)];
    const dir = join(
      OUT_DIR,
      `${fence.readme.replaceAll(/[^\w]+/gu, "_")}_${fence.group ?? example ?? `L${fence.line}`}`,
    );
    if (example !== undefined) examples.set(dir, example);
    for (const [name, code] of filesOf(fence)) {
      // TypeScript accepts a parenthesized expression, but Next needs a directive.
      if (/^\s*\(\s*["']use (?:client|server)["']\s*\)\s*;?\s*$/mu.test(code)) {
        fail(`${fence.readme}:${fence.line}: remove parentheses around the directive in ${name}`);
      }
      const file = resolve(dir, name);
      if (!file.startsWith(dir + sep) || existsSync(file)) {
        fail(`${fence.readme}:${fence.line}: invalid or duplicate sample path ${name}`);
      }
      mkdirSync(dirname(file), { recursive: true });
      // A `.ts` header naming a module that holds JSX (`// i18n.ts` in a ```tsx fence) stays `.ts`.
      writeFileSync(file, `${code}\n`);
    }
  }
  for (const [dir, example] of examples) {
    cpSync(resolve(ROOT, "examples", example, "src"), join(dir, "src"), {
      recursive: true,
      force: false,
    });
  }
  writeImportsEntries(examples);
  for (const [name, target] of Object.entries(LINKED_PACKAGES)) {
    const link = join(OUT_DIR, "node_modules", name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(resolve(ROOT, target), link, "junction");
  }
  writeFileSync(join(OUT_DIR, "tsconfig.json"), JSON.stringify(snippetTsconfig(), null, 2));
  execFileSync(
    process.execPath,
    [resolve(ROOT, "node_modules/typescript/bin/tsc"), "-p", OUT_DIR, "--pretty", "false"],
    { cwd: ROOT, stdio: "inherit" },
  );
  return fences.length;
}

const RETIRED_FORMS: readonly [RegExp, string][] = [
  [
    /satisfies LocaleShape</u,
    "another language's file is `{ ... } satisfies TranslationOf<typeof ns>`",
  ],
  // `defineMessages(...) satisfies TranslationOf<...>`: only the main language calls it.
  [
    /\)\s*satisfies TranslationOf</u,
    "another language's file is plain words: `{ ... } satisfies TranslationOf<typeof ns>`",
  ],
  // A path ending in a language (`./locales/checkout/en`), not a namespace name.
  [
    /from ["'][^"'#\0]*\/locales\/[^"']*\/[a-z]{2,3}(?:-[A-Za-z]{2,4})?(?:\.[cm]?tsx?)?["']/u,
    "code imports a namespace by its `#locales/...` name",
  ],
];

function checkRetiredForms(): string[] {
  const readmes = [
    ...SNIPPET_READMES,
    ...readdirSync(resolve(ROOT, "examples"), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && existsSync(resolve(ROOT, "examples", entry.name, "README.md")),
      )
      .map((entry) => `examples/${entry.name}/README.md`),
  ];
  const problems: string[] = [];
  for (const readme of readmes) {
    readFileSync(resolve(ROOT, readme), "utf8")
      .split("\n")
      .forEach((line, index) => {
        for (const [pattern, fix] of RETIRED_FORMS)
          if (pattern.test(line)) problems.push(`${readme}:${index + 1}: retired form (${fix})`);
      });
  }
  return problems;
}

const write = process.argv.includes("--write");
const retired = checkRetiredForms();
if (retired.length > 0) {
  console.error(`[typedintl] check-docs: ${retired.join("\n")}`);
  process.exitCode = 1;
}
const stale = syncRuleList(write);
if (stale.length > 0 && !write) {
  console.error(
    `[typedintl] check-docs: the rule list is stale in ${stale.join(", ")}: run \`pnpm check:docs --write\``,
  );
  process.exitCode = 1;
} else if (stale.length > 0) {
  console.log(`Updated the rule list in ${stale.join(", ")}`);
}
try {
  const count = checkSnippets();
  console.log(`check:docs: ${count} documentation code samples type-check`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
