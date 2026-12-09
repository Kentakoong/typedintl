import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

interface SizeBudget {
  name: string;
  entry: string;
  exports?: readonly string[];
  maxGzipBytes: number;
  /** Module paths (substrings of esbuild metafile inputs) that must not be bundled. */
  forbidInputs?: readonly string[];
  /** More entries bundled together with `entry` (needs `exports`), for realistic app bundles. */
  also?: readonly { readonly entry: string; readonly exports: readonly string[] }[];
}

const BUDGETS: readonly SizeBudget[] = [
  {
    name: "typedintl (createIntl)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl"],
    // Includes the `t.match` lookup that skips splitting the joined key (~85 B, 2x faster `t.match`).
    maxGzipBytes: 2990,
  },
  {
    name: "typedintl (defineI18n)",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["defineI18n", "glob"],
    maxGzipBytes: 6153,
  },
  {
    // defineI18n only bundles the simple syntax; the ICU parser is opt-in (`syntax: icuSyntax`).
    name: "typedintl (full barrel)",
    entry: "packages/typedintl/dist/core/index.js",
    // Includes `messagesOf` (~30 B with the core already bundled).
    maxGzipBytes: 6500,
  },
  {
    name: "typedintl/config",
    entry: "packages/typedintl/dist/config/index.js",
    maxGzipBytes: 183,
  },
  {
    name: "typedintl/intl",
    entry: "packages/typedintl/dist/intl/index.js",
    // Includes `selectPlural` (~230 B): cached `Intl.PluralRules` with memoized counts.
    maxGzipBytes: 2380,
  },
  {
    name: "typedintl/server",
    entry: "packages/typedintl/dist/server/index.js",
    maxGzipBytes: 3550,
  },
  {
    name: "typedintl/server/hono",
    entry: "packages/typedintl/dist/server/hono/index.js",
    exports: ["i18nMiddleware"],
    maxGzipBytes: 3480,
  },
  {
    name: "typedintl/server/hono (problemHandler)",
    entry: "packages/typedintl/dist/server/hono/index.js",
    exports: ["problemHandler"],
    // Carries Vary / Set-Cookie / Content-Language from c.res onto onError responses.
    maxGzipBytes: 794,
  },
  {
    name: "typedintl/syntax/icu",
    entry: "packages/typedintl/dist/syntax/icu/index.js",
    maxGzipBytes: 11370,
  },
  {
    name: "typedintl/syntax/icu/runtime",
    entry: "packages/typedintl/dist/syntax/icu/runtime/index.js",
    // Includes `registerCompiled` / `hasCompiled` (the build plugins' realm-global registry, which
    // accepts verbose IR and the packed format; the packed decoder itself tree-shakes away here),
    // and the plural memos (memoized categories and `#` text for every count: ~4x faster plurals).
    maxGzipBytes: 3090,
  },
  {
    // The build plugins alias `typedintl/syntax/icu` here: same API, IR from the global registry.
    name: "typedintl/syntax/icu/precompiled",
    entry: "packages/typedintl/dist/syntax/icu/precompiled/index.js",
    // Includes the lazy packed-format decoder (~0.9 KB with its registry code): it saves ~10-25 B
    // gzip per message.
    maxGzipBytes: 3720,
    forbidInputs: [
      "node_modules/@formatjs/icu-messageformat-parser/",
      "node_modules/@formatjs/icu-skeleton-parser/",
    ],
  },
  {
    name: "typedintl/syntax/i18next",
    entry: "packages/typedintl/dist/syntax/i18next/index.js",
    // Includes `selectPlural` with its memo.
    maxGzipBytes: 670,
  },
  {
    name: "typedintl/providers/react",
    entry: "packages/typedintl/dist/providers/react/index.js",
    exports: [
      "createReactIntl",
      "IntlContext",
      "IntlProvider",
      "T",
      "useLocale",
      "useNow",
      "useOnLocaleChange",
      "useTranslations",
    ],
    maxGzipBytes: 1185,
  },
  {
    name: "typedintl/providers/react (defineI18n)",
    entry: "packages/typedintl/dist/providers/react/index.js",
    exports: ["defineI18n"],
    maxGzipBytes: 7096,
  },
  { name: "typedintl/seo", entry: "packages/typedintl/dist/seo/index.js", maxGzipBytes: 3070 },
  {
    name: "typedintl/providers/next/client",
    entry: "packages/typedintl/dist/providers/next/client.js",
    maxGzipBytes: 7190,
  },
  {
    name: "typedintl/providers/next/server",
    entry: "packages/typedintl/dist/providers/next/server.js",
    maxGzipBytes: 6595,
  },
  {
    name: "typedintl/providers/tanstack-start",
    entry: "packages/typedintl/dist/providers/tanstack-start/index.js",
    maxGzipBytes: 4130,
  },
  { name: "typedintl/next", entry: "packages/typedintl/dist/next/index.js", maxGzipBytes: 2830 },
  {
    name: "typedintl/errors (1 adapter)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createErrorResolver", "structuredCodeAdapter"],
    maxGzipBytes: 2739,
  },
  {
    name: "typedintl/errors (client)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createErrorClient", "errorMessages"],
    // Includes Retry-After parsing, status-based `retryable`, gRPC `domain` codes, the in-process
    // `ProblemError` wire form and `toFormErrors` prefixes + `unmatched` (~290 B).
    maxGzipBytes: 6425,
  },
  {
    name: "typedintl/errors (contract)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["defineErrors", "p", "validationCodes"],
    // The registry validator is dev-only: esbuild defines NODE_ENV=production (browser + minify).
    // Includes the `validation.{greater_than,less_than,min_date,max_date}` preset codes (~20 B).
    maxGzipBytes: 1420,
  },
  {
    name: "typedintl/errors (server)",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["createProblems", "defineErrors", "p", "validationCodes"],
    // Production wire safety: declared-only encoding, param checks, never-throw rendering.
    // Includes the date / exclusive / bigint issue mapping and the new preset codes (~210 B).
    maxGzipBytes: 5410,
  },
  {
    name: "typedintl/forms (core helpers)",
    entry: "packages/typedintl/dist/forms/index.js",
    exports: ["formatError", "applyApiErrors"],
    maxGzipBytes: 1899,
  },
  {
    // A typical React SPA: createIntl with the built-in simple syntax plus the provider and hooks.
    name: "app: core + React provider + simple",
    entry: "packages/typedintl/dist/core/index.js",
    exports: ["createIntl", "simpleSyntax"],
    also: [
      {
        entry: "packages/typedintl/dist/providers/react/index.js",
        exports: ["IntlProvider", "useLocale", "useTranslations"],
      },
    ],
    maxGzipBytes: 3664,
  },
  {
    name: "app: errors client + bindErrors",
    entry: "packages/typedintl/dist/errors/index.js",
    exports: ["bindErrors", "createErrorClient", "errorMessages"],
    maxGzipBytes: 6465,
  },
];

async function measureBudget(item: SizeBudget): Promise<{ ok: boolean; line: string }> {
  const absEntry = resolve(process.cwd(), item.entry);
  if (!existsSync(absEntry)) {
    return { ok: false, line: `${item.name.padEnd(40)} MISSING: ${item.entry}` };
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
          metafile: true,
          external,
        }
      : {
          stdin: {
            contents: [{ entry: item.entry, exports: item.exports }, ...(item.also ?? [])]
              .map((part) => `export { ${part.exports.join(", ")} } from "./${part.entry}";`)
              .join("\n"),
            resolveDir: process.cwd(),
            loader: "js",
          },
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          metafile: true,
          external,
        },
  );

  const output = result.outputFiles[0];
  if (!output) {
    return { ok: false, line: `${item.name.padEnd(40)} EMPTY OUTPUT` };
  }

  const inputs = Object.keys(result.metafile.inputs);
  const leaked = (item.forbidInputs ?? []).filter((forbidden) =>
    inputs.some((input) => input.includes(forbidden)),
  );
  if (leaked.length > 0) {
    return { ok: false, line: `${item.name.padEnd(40)} BUNDLES FORBIDDEN: ${leaked.join(", ")}` };
  }

  const minBytes = output.contents.byteLength;
  const gzipBytes = gzipSync(output.contents, { level: 9 }).byteLength;
  const ok = gzipBytes <= item.maxGzipBytes;

  return {
    ok,
    line:
      item.name.padEnd(40) +
      `${minBytes} B`.padStart(12) +
      `${gzipBytes} B`.padStart(12) +
      `${item.maxGzipBytes} B`.padStart(12) +
      `  ${ok ? "PASS" : "FAIL"}`,
  };
}

async function main(): Promise<void> {
  console.log(
    "Subpath".padEnd(40) +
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
