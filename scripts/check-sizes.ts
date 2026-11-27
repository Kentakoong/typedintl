import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

interface SizeBudget {
  name: string;
  entry: string;
  exports?: readonly string[];
  maxGzipBytes: number;
}

const BUDGETS: readonly SizeBudget[] = [
  {
    name: "typedintl (createIntl)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl"],
    maxGzipBytes: 2923,
  },
  {
    name: "typedintl (full barrel)",
    entry: "packages/typedintl/dist/core/index.js",
    maxGzipBytes: 3207,
  },
  { name: "typedintl/intl", entry: "packages/typedintl/dist/intl/index.js", maxGzipBytes: 2100 },
  {
    name: "typedintl/server",
    entry: "packages/typedintl/dist/server/index.js",
    maxGzipBytes: 3550,
  },
  {
    name: "typedintl/syntax/icu",
    entry: "packages/typedintl/dist/syntax/icu/index.js",
    maxGzipBytes: 11675,
  },
  {
    name: "typedintl/syntax/icu/runtime",
    entry: "packages/typedintl/dist/syntax/icu/runtime/index.js",
    maxGzipBytes: 3053,
  },
  {
    name: "typedintl/syntax/i18next",
    entry: "packages/typedintl/dist/syntax/i18next/index.js",
    maxGzipBytes: 710,
  },
  {
    name: "typedintl/providers/react",
    entry: "packages/typedintl/dist/providers/react/index.js",
    maxGzipBytes: 1227,
  },
  { name: "typedintl/seo", entry: "packages/typedintl/dist/seo/index.js", maxGzipBytes: 2982 },
  {
    name: "typedintl/providers/next/client",
    entry: "packages/typedintl/dist/providers/next/client.js",
    maxGzipBytes: 7042,
  },
  {
    name: "typedintl/providers/next/server",
    entry: "packages/typedintl/dist/providers/next/server.js",
    maxGzipBytes: 6677,
  },
  {
    name: "typedintl/errors (1 adapter)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createErrorResolver", "structuredCodeAdapter"],
    maxGzipBytes: 2600,
  },
  {
    name: "typedintl/forms (core helpers)",
    entry: "packages/typedintl/dist/forms/index.js",
    exports: ["formatError", "applyApiErrors"],
    maxGzipBytes: 1899,
  },
];

async function measureBudget(item: SizeBudget): Promise<{ ok: boolean; line: string }> {
  const absEntry = resolve(process.cwd(), item.entry);
  if (!existsSync(absEntry)) {
    return { ok: false, line: `${item.name.padEnd(28)} MISSING: ${item.entry}` };
  }

  const external = ["react", "react-dom", "next", "next/*", "zod", "zod/*", "node:*"];
  const result = await build(
    item.exports === undefined
      ? {
          entryPoints: [absEntry],
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          external,
        }
      : {
          stdin: {
            contents: `export { ${item.exports.join(", ")} } from "./${item.entry}";`,
            resolveDir: process.cwd(),
            loader: "js",
          },
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          external,
        },
  );

  const output = result.outputFiles[0];
  if (!output) {
    return { ok: false, line: `${item.name.padEnd(28)} EMPTY OUTPUT` };
  }

  const minBytes = output.contents.byteLength;
  const gzipBytes = gzipSync(output.contents, { level: 9 }).byteLength;
  const ok = gzipBytes <= item.maxGzipBytes;

  return {
    ok,
    line:
      item.name.padEnd(28) +
      `${minBytes} B`.padStart(12) +
      `${gzipBytes} B`.padStart(12) +
      `${item.maxGzipBytes} B`.padStart(12) +
      `  ${ok ? "PASS" : "FAIL"}`,
  };
}

async function main(): Promise<void> {
  console.log(
    "Subpath".padEnd(28) +
      "Minified".padStart(12) +
      "Gzipped".padStart(12) +
      "Budget".padStart(12) +
      "  Status",
  );
  console.log("-".repeat(74));

  const results = await Promise.all(BUDGETS.map((budget) => measureBudget(budget)));
  for (const res of results) {
    console.log(res.line);
  }

  if (results.some((res) => !res.ok)) {
    process.exitCode = 1;
  }
}

await main();
