import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isArr, isObj, str } from "@typedintl/shared";
import { build } from "esbuild";

function run(cmd: string, args: string[], cwd: string): string {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function packWorkspace(pkgDir: string, destDir: string): string {
  const raw = run("pnpm", ["pack", "--pack-destination", destDir, "--json"], pkgDir).trim();
  const parsed: unknown = JSON.parse(raw);
  const entry = isArr(parsed) ? parsed[0] : parsed;
  const filename = isObj(entry) ? str(entry["filename"]) : undefined;
  if (filename === undefined || filename.length === 0) {
    throw new Error(`Failed to read packed filename from ${pkgDir}: ${raw}`);
  }
  return filename;
}

async function main(): Promise<void> {
  const root = process.cwd();
  const workDir = mkdtempSync(join(tmpdir(), "typedintl-pack-smoke-"));
  const tarDir = join(workDir, "tarballs");
  const appDir = join(workDir, "consumer");
  mkdirSync(tarDir, { recursive: true });
  mkdirSync(appDir, { recursive: true });

  try {
    const sharedTgz = packWorkspace(resolve(root, "packages/shared"), tarDir);
    const typedintlTgz = packWorkspace(resolve(root, "packages/typedintl"), tarDir);
    const cliTgz = packWorkspace(resolve(root, "packages/cli"), tarDir);

    writeFileSync(
      join(appDir, "package.json"),
      JSON.stringify(
        {
          name: "typedintl-pack-smoke-consumer",
          private: true,
          type: "module",
          dependencies: {
            "@typedintl/shared": `file:${sharedTgz}`,
            typedintl: `file:${typedintlTgz}`,
          },
          devDependencies: {
            "@typedintl/cli": `file:${cliTgz}`,
          },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(appDir, "pnpm-workspace.yaml"),
      `overrides:\n  "@typedintl/shared": "file:${sharedTgz}"\n  typedintl: "file:${typedintlTgz}"\n`,
    );

    run("pnpm", ["install", "--no-lockfile"], appDir);

    // 1. Verify all zero-peer-dep subpath ESM imports execute cleanly in Node without React/Next/Zod installed
    run(
      "node",
      [
        "--input-type=module",
        "-e",
        [
          `import { createIntl, TYPEDINTL_VERSION } from "typedintl";`,
          `import { createIntlFormatters } from "typedintl/intl";`,
          `import { detectLocale, runWithLocale } from "typedintl/server";`,
          `import { defineLocalizedRoutes, getLocaleInfo } from "typedintl/seo";`,
          `import { createICUSyntax, icuSyntax, parseICU } from "typedintl/syntax/icu";`,
          `import { i18nextSyntax } from "typedintl/syntax/i18next";`,
          `import { createErrorResolver, structuredCodeAdapter } from "typedintl/errors";`,
          `import { formatError, applyApiErrors } from "typedintl/forms";`,
          `if (TYPEDINTL_VERSION !== "0.0.0") throw new Error("version mismatch");`,
          `const intl = createIntl({ defaultLocale: "en", locales: { en: { hi: "Hi {name}" } } });`,
          `if (intl.t("hi", { name: "Smoke" }) !== "Hi Smoke") throw new Error("core failed");`,
          `if (typeof createIntlFormatters !== "function" || typeof detectLocale !== "function" || typeof runWithLocale !== "function") throw new Error("exports missing");`,
          `if (typeof defineLocalizedRoutes !== "function" || getLocaleInfo("ar").dir !== "rtl") throw new Error("seo failed");`,
          `if (typeof createICUSyntax !== "function" || typeof icuSyntax !== "object" || typeof parseICU !== "function" || typeof i18nextSyntax !== "function") throw new Error("syntax failed");`,
          `if (typeof createErrorResolver !== "function" || typeof structuredCodeAdapter !== "object") throw new Error("errors failed");`,
          `if (typeof formatError !== "function" || typeof applyApiErrors !== "function") throw new Error("forms failed");`,
        ].join("\n"),
      ],
      appDir,
    );

    // 2. Verify React, Next client ("default"), and Next RSC ("react-server") exports + zero server/zod leaks in client bundles
    const bundleChecks = [
      {
        label: "client:typedintl",
        code: `export { createIntl } from "typedintl";`,
        forbid: ["async_hooks", "zod", "cookie", "intl-localematcher", "icu-messageformat-parser"],
      },
      {
        label: "client:react",
        code: `export { IntlProvider, useTranslations } from "typedintl/providers/react";`,
        forbid: ["async_hooks", "zod", "cookie", "intl-localematcher", "icu-messageformat-parser"],
      },
      {
        label: "client:next-default",
        code: `export { createNextIntl } from "typedintl/providers/next";`,
        forbid: ["async_hooks", "zod", "cookie", "intl-localematcher", "icu-messageformat-parser"],
      },
      {
        label: "rsc:next-react-server",
        code: `export { createNextIntl } from "typedintl/providers/next";`,
        conditions: ["react-server"],
        forbid: ["async_hooks", "zod", "intl-localematcher", "icu-messageformat-parser"],
      },
      {
        label: "client:forms",
        code: `export { formatError, applyApiErrors } from "typedintl/forms";`,
        forbid: ["async_hooks", "zod", "cookie", "intl-localematcher", "icu-messageformat-parser"],
      },
    ];

    const built = await Promise.all(
      bundleChecks.map((check) =>
        build({
          stdin: { contents: check.code, resolveDir: appDir, loader: "js" },
          bundle: true,
          format: "esm",
          minify: true,
          treeShaking: true,
          write: false,
          ...(check.conditions === undefined ? {} : { conditions: check.conditions }),
          external: ["react", "react-dom", "next", "next/*", "node:*"],
        }),
      ),
    );

    for (const [idx, res] of built.entries()) {
      const check = bundleChecks[idx];
      if (!check) continue;
      const text = res.outputFiles?.[0]?.text ?? "";
      for (const forbidden of check.forbid) {
        if (text.includes(forbidden)) {
          throw new Error(`Unexpected '${forbidden}' leakage in bundle '${check.label}'`);
        }
      }
    }

    // 3. Verify CLI binary executes cleanly
    const ver = run(join(appDir, "node_modules/.bin/typedintl"), ["--version"], appDir).trim();
    if (ver !== "0.0.0") throw new Error(`Unexpected CLI version: ${ver}`);

    mkdirSync(join(appDir, "locales"), { recursive: true });
    mkdirSync(join(appDir, "src"), { recursive: true });
    writeFileSync(join(appDir, "locales/en.json"), JSON.stringify({ hello: "Hello" }));
    writeFileSync(join(appDir, "locales/th.json"), JSON.stringify({ hello: "สวัสดี" }));
    writeFileSync(
      join(appDir, "src/App.tsx"),
      `export const App = () => <div>{t("hello")}</div>;\n`,
    );
    writeFileSync(
      join(appDir, "typedintl.config.json"),
      JSON.stringify({
        defaultLocale: "en",
        locales: ["en", "th"],
        catalogs: ["locales/*.json"],
        include: ["src/**/*.tsx"],
      }),
    );
    run(join(appDir, "node_modules/.bin/typedintl"), ["check", "--format", "json"], appDir);

    console.log("pack:smoke PASSED (all subpaths, react-server, zero client leaks, CLI check)");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

await main();
