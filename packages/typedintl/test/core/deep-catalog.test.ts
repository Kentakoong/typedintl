import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// A catalog keyed by deep folder paths (namespaces 2-10 segments deep, keys 1-8 levels inside a
// namespace, 9,000 keys), type-checked as its own program because it augments `Register` with
// `maxDepth: 16`. The shape follows a real app's catalog: how deep its namespaces and keys go.

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const BASE = join(ROOT, "tsconfig.base.json");
const TSC = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);
/**
 * Whole program, typedintl sources included. Measured 4.58M (TS 7.0): 0.86M for the sources and
 * `createIntl`, 0.38M for 300 `t.scope()`, 1.72M for 9,000 scoped calls (about 190 each) and 1.62M
 * for 300 calls with full root keys (about 5.4k each, the costly style on a deep catalog).
 */
const MAX_INSTANTIATIONS = 5_500_000;

/** Deterministic PRNG (mulberry32), so the catalog is the same on every run. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Pick from `[value, weight]` pairs. */
function weighted(next: () => number, table: readonly (readonly [number, number])[]): number {
  const total = table.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = next() * total;
  for (const [value, weight] of table) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return table.at(-1)?.[0] ?? 1;
}

// Distributions of the reference catalog (601 namespaces, 23,391 keys).
const NAMESPACE_DEPTH = [
  [2, 26],
  [3, 142],
  [4, 186],
  [5, 127],
  [6, 80],
  [7, 27],
  [8, 8],
  [9, 3],
  [10, 1],
] as const;
const KEY_DEPTH = [
  [1, 1860],
  [2, 7735],
  [3, 7391],
  [4, 3191],
  [5, 2625],
  [6, 463],
  [7, 107],
  [8, 19],
] as const;
const SEGMENTS = [
  "pages",
  "components",
  "courses",
  "[courseId]",
  "edit",
  "settings",
  "{-$locale}",
  "live-classes",
  "billing",
  "_components",
];

type Kind = "text" | "params" | "plural" | "rich";

/** 70% plain text, 15% params, 10% plurals, 5% rich text. */
function kindOf(roll: number): Kind {
  if (roll < 0.7) return "text";
  if (roll < 0.85) return "params";
  return roll < 0.95 ? "plural" : "rich";
}
interface Message {
  readonly path: readonly string[];
  readonly kind: Kind;
}

interface Tree {
  [key: string]: Tree | string;
}

function generate(): { catalog: Tree; namespaces: Map<string, Message[]> } {
  const next = random(20_261_215);
  const catalog: Tree = {};
  const namespaces = new Map<string, Message[]>();
  const put = (path: readonly string[], text: string): void => {
    let node = catalog;
    for (const segment of path.slice(0, -1)) {
      const child = node[segment];
      if (typeof child === "string") return;
      if (child === undefined) {
        const created: Tree = {};
        node[segment] = created;
        node = created;
      } else {
        node = child;
      }
    }
    const leaf = path.at(-1) ?? "x";
    node[leaf] ??= text;
  };
  for (let index = 0; namespaces.size < 300; index++) {
    const depth = weighted(next, NAMESPACE_DEPTH);
    const namespace = Array.from({ length: depth }, (_, level) =>
      level === depth - 1
        ? `ns${index}`
        : (SEGMENTS[Math.floor(next() * SEGMENTS.length)] ?? "pages"),
    );
    const messages: Message[] = [];
    for (let key = 0; key < 30; key++) {
      const keyDepth = weighted(next, KEY_DEPTH);
      const path = [
        ...Array.from({ length: keyDepth - 1 }, (_, level) => `g${level}x${key % 4}`),
        `k${key}`,
      ];
      const kind = kindOf(next());
      const text = {
        text: `Label ${key} of section ${index}`,
        params: `Hello {first} {last}, item ${key}`,
        plural: `{count, plural, one {# file} other {# files}}`,
        rich: `Read the <b>terms</b> for {first}`,
      }[kind];
      put([...namespace, ...path], text);
      messages.push({ path, kind });
    }
    namespaces.set(namespace.join("."), messages);
  }
  return { catalog, namespaces };
}

const ARGS: Record<Kind, string> = {
  text: "",
  params: `, { first: "Ada", last: "Lovelace" }`,
  plural: ", { count: 3 }",
  rich: `, { first: "Ada", b: (chunks) => chunks }`,
};

function writeProject(dir: string): void {
  const { catalog, namespaces } = generate();
  const lines: string[] = [];
  let index = 0;
  for (const [namespace, messages] of namespaces) {
    lines.push(`const s${index} = t.scope(${JSON.stringify(namespace)});`);
    for (const message of messages) {
      lines.push(`s${index}(${JSON.stringify(message.path.join("."))}${ARGS[message.kind]});`);
    }
    // Full dotted keys from the root, as a translation-key type would hold them.
    const first = messages[0];
    if (first !== undefined) {
      lines.push(
        `t(${JSON.stringify(`${namespace}.${first.path.join(".")}`)}${ARGS[first.kind]});`,
      );
    }
    index++;
  }
  const [deepest] = [...namespaces.entries()].toSorted(
    (a, b) => b[0].split(".").length - a[0].split(".").length,
  );
  const typo = deepest === undefined ? "x" : `${deepest[0]}.nope`;
  writeFileSync(
    join(dir, "catalog.ts"),
    `export const en = ${JSON.stringify(catalog)} as const;\n`,
  );
  writeFileSync(
    join(dir, "usage.ts"),
    [
      `import { createIntl } from "@typedintl/core";`,
      `import { icuSyntax } from "@typedintl/core/syntax/icu";`,
      `import { en } from "./catalog.js";`,
      `declare module "@typedintl/core" { interface Register { maxDepth: 16 } }`,
      `const { t } = createIntl({ defaultLocale: "en", locales: { en }, syntax: icuSyntax });`,
      ...lines,
      `// @ts-expect-error unknown key below a deep namespace`,
      `t(${JSON.stringify(typo)});`,
      `// @ts-expect-error missing params`,
      `t.scope(${JSON.stringify([...namespaces.keys()][0])})("k0", { wrong: 1 });`,
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: BASE,
      compilerOptions: {
        noEmit: true,
        rootDir: "/",
        noPropertyAccessFromIndexSignature: false,
        typeRoots: [join(ROOT, "node_modules/@types")],
        types: ["node"],
        paths: {
          "@typedintl/core": [join(SRC, "core/index.ts")],
          "@typedintl/core/syntax/icu": [join(SRC, "syntax/icu/index.ts")],
        },
      },
      include: ["*.ts", join(SRC, "env.d.ts")],
    }),
  );
}

const dirs: string[] = [];
afterAll(() => {
  if (process.env["TYPEDINTL_KEEP_FIXTURE"] === undefined) {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
});

describe("deep catalogs with Register maxDepth", () => {
  it("types 9,000 keys under folder-path namespaces 14 levels deep within the budget", () => {
    const dir = mkdtempSync(join(tmpdir(), "typedintl-deep-"));
    dirs.push(dir);
    if (process.env["TYPEDINTL_KEEP_FIXTURE"] !== undefined) console.log(dir);
    mkdirSync(dir, { recursive: true });
    writeProject(dir);
    let output: string;
    try {
      output = execFileSync(
        process.execPath,
        [TSC, "-p", join(dir, "tsconfig.json"), "--extendedDiagnostics", "--pretty", "false"],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } catch (error) {
      const stdout =
        typeof error === "object" && error !== null && "stdout" in error
          ? String(error.stdout)
          : String(error);
      throw new Error(`tsc failed:\n${stdout.slice(0, 3000)}`, { cause: error });
    }
    const instantiations = Number(/Instantiations:\s+(\d+)/u.exec(output)?.[1]);
    expect(output).not.toMatch(/error TS/u);
    expect(instantiations).toBeGreaterThan(0);
    expect(instantiations).toBeLessThan(MAX_INSTANTIATIONS);
  }, 120_000);
});
