import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// The app the namespace runtime's page cost is measured on: 20 namespaces in 12 locales, 6 lazy
// routes that share some, and an entry that uses two. `vite-size.scale.test.ts` holds its numbers
// to 0.3.1's; the benchmarks (`benchmarks/src/firstload.ts`) build it to report them. No Vitest
// import here: the benchmarks load this file outside Vitest.

export const SIZE_APP_LOCALES = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
  "sv",
  "pl",
  "cs",
  "ja",
  "th",
];
export const SIZE_APP_NAMESPACES = 20;
export const SIZE_APP_ROUTES = 6;

const nameOf = (index: number): string => `n${String(index).padStart(2, "0")}`;

/**
 * Writes the app into `root` (an empty directory from which `@typedintl/core` resolves).
 *
 * @param root - The app's directory.
 * @param bundled - With one more namespace, a bundled one (`fatal`, three short messages in
 *   each locale), which the entry reads as plain data.
 */
export function writeSizeApp(root: string, bundled = false): void {
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write(
    "package.json",
    JSON.stringify({
      name: "@fixture/size",
      private: true,
      type: "module",
      imports: { "#locales/*": "./src/locales/en/*.ts" },
    }),
  );
  write(
    "typedintl.config.ts",
    `import { defineConfig } from "@typedintl/core/config";\nexport default defineConfig({ locales: ${JSON.stringify(SIZE_APP_LOCALES)}, catalogs: "src/locales/{locale}/{namespace}.ts" });\n`,
  );
  for (let index = 0; index < SIZE_APP_NAMESPACES; index++) {
    for (const locale of SIZE_APP_LOCALES) {
      const words = `{ title: "${locale} title ${index}", body: "${locale} body {name} ${index}", nested: { a: "${locale} a ${index}", b: "${locale} b ${index}" } }`;
      write(
        `src/locales/${locale}/${nameOf(index)}.ts`,
        locale === "en"
          ? `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words});\n`
          : `import type { TranslationOf } from "@typedintl/core";\nimport type source from "#locales/${nameOf(index)}";\n\nexport default ${words} satisfies TranslationOf<typeof source>;\n`,
      );
    }
  }
  write(
    "src/i18n.ts",
    `import { defineI18n } from "@typedintl/core";\nimport { namespaces } from "@typedintl/core/namespace";\nimport config from "../typedintl.config";\nexport const i18n = defineI18n({ config, load: namespaces() });\n`,
  );
  if (bundled) {
    for (const locale of SIZE_APP_LOCALES) {
      const words = `{ title: "${locale} broke", body: "${locale} try again", retry: "${locale} retry" }`;
      write(
        `src/locales/${locale}/fatal.ts`,
        locale === "en"
          ? `import { defineMessages } from "@typedintl/core";\n\nexport default defineMessages(${words}, { bundled: true });\n`
          : `import type { TranslationOf } from "@typedintl/core";\nimport type source from "#locales/fatal";\n\nexport default ${words} satisfies TranslationOf<typeof source>;\n`,
      );
    }
  }
  const fatal = bundled
    ? [
        'import { bundledWords } from "@typedintl/core/namespace";\nimport fatal from "#locales/fatal";\n',
        "(globalThis as { fatal?: unknown }).fatal = (locale: string) => bundledWords(fatal)[locale as never];\n",
      ]
    : ["", ""];
  const routes: string[] = [];
  for (let route = 0; route < SIZE_APP_ROUTES; route++) {
    const used = [
      0,
      2 + 3 * route,
      3 + 3 * route,
      4 + 3 * route,
      2 + 3 * ((route + 1) % SIZE_APP_ROUTES),
    ];
    routes.push(`  r${route}: () => import("./routes/r${route}"),`);
    write(
      `src/routes/r${route}.ts`,
      `${used.map((index) => `import ${nameOf(index)} from "#locales/${nameOf(index)}";`).join("\n")}\nimport { i18n } from "../i18n";\n\nexport async function render(): Promise<string> {\n  const ts = await Promise.all([${used.map((index) => `i18n.intl.loadNamespace(${nameOf(index)})`).join(", ")}]);\n  return ts.map((t) => t("title")).join(" | ");\n}\n`,
    );
  }
  write(
    "src/main.ts",
    `${fatal[0] ?? ""}import n00 from "#locales/n00";\nimport n01 from "#locales/n01";\nimport { i18n } from "./i18n";\n\nconst routes = {\n${routes.join("\n")}\n};\n\nexport async function render(locale: string, page: keyof typeof routes): Promise<string> {\n  await i18n.intl.setLocale(locale as never);\n  const [a, b] = await Promise.all([i18n.intl.loadNamespace(n00), i18n.intl.loadNamespace(n01)]);\n  const route = await routes[page]();\n  return [a("title"), b("title"), await route.render()].join(" | ");\n}\n(globalThis as { render?: unknown }).render = render;\n${fatal[1] ?? ""}`,
  );
  write(
    "index.html",
    '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>\n',
  );
}

interface Manifest {
  readonly [key: string]: { readonly file: string; readonly imports?: readonly string[] };
}

const isManifest = (value: unknown): value is Manifest =>
  typeof value === "object" && value !== null && "index.html" in value;

/**
 * The files a first load needs before anything runs: the entry and what it imports statically,
 * from a client build's `.vite/manifest.json`.
 *
 * @param manifest - The parsed manifest.
 * @returns The entry's file, then the files of its static closure.
 */
export function rootFilesOf(manifest: unknown): string[] {
  if (!isManifest(manifest)) throw new TypeError("no manifest");
  const seen = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    for (const imported of manifest[key]?.imports ?? []) visit(imported);
  };
  visit("index.html");
  return [...seen].map((key) => manifest[key]?.file ?? key);
}
