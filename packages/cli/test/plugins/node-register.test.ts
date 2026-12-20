import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { namespaceId } from "../../src/plugins/namespace-index.js";
import { fixtureCopy, fixtures, workspaceCopy } from "../helpers/namespace-build.js";

// Plain Node.js runs of apps that import their namespaces through package.json `imports`
// (`#locales/greet`) and a workspace package's `exports` (`@fixture/kit/locales/forms`), with and
// without `--import @typedintl/cli/register` (the built CLI: `pnpm build` first, as CI does). With
// the hook each import is a handle with a loader per locale; without it, the default locale's
// words. namespace-runtimes.test.ts covers relative imports of `.mjs` catalogs.

const dist = path.join(import.meta.dirname, "../../dist");
const register = pathToFileURL(path.join(dist, "register.js")).href;
const built = existsSync(path.join(dist, "register.js"));
/** The repository: the workspace root of a fixture without a workspace of its own. */
const repository = path.join(fixtures, "../../../..");
const idOf = (root: string, namespace: string): string =>
  namespaceId({ root, workspaceRoot: repository }, namespace);

/** Runs `node [--import register] <script> ...args` in `cwd` and parses what it printed. */
function run(cwd: string, script: string, args: readonly string[], hook: boolean): unknown {
  const result = spawnSync(
    process.execPath,
    [...(hook ? ["--import", register] : []), script, ...args],
    { cwd, encoding: "utf8", timeout: 30_000 },
  );
  if (result.status !== 0) throw new Error(`node ${script} failed:\n${result.stderr}`);
  return JSON.parse(result.stdout);
}

describe.skipIf(!built)("node: an app (node-ns-app)", () => {
  it("with the hook: handles per locale, German and Thai words, Thai's missing namespace in English", () => {
    const root = fixtureCopy("node-ns-app");
    expect(run(root, "src/app.mjs", ["de", "th", "en"], true)).toEqual({
      namespaces: {
        greet: { id: idOf(root, "greet"), locales: ["de", "en", "th"] },
        shop: { id: idOf(root, "shop"), locales: ["de", "en"] },
      },
      rendered: {
        de: "Hallo Ada | Dein Warenkorb | Hier ist nichts",
        th: "สวัสดี Ada | Your cart | Nothing here",
        en: "Hello Ada | Your cart | Nothing here",
      },
    });
  }, 40_000);

  it("with the hook and a config that extends a shared base: the base's catalogs and locales", () => {
    const root = fixtureCopy("node-ns-app");
    // The package's own config adds nothing: catalogs and locales come from the workspace base.
    writeFileSync(
      path.join(root, "typedintl.base.ts"),
      [
        'import { defineConfig } from "@typedintl/core/config";',
        'export default defineConfig({ locales: ["en", "de", "th"], requiredLocales: ["en", "de"], catalogs: "src/locales/{locale}/{namespace}.ts" });',
        "",
      ].join("\n"),
    );
    writeFileSync(
      path.join(root, "typedintl.config.ts"),
      [
        'import { extendConfig } from "@typedintl/core/config";',
        'import base from "./typedintl.base.ts";',
        "export default extendConfig(base, {});",
        "",
      ].join("\n"),
    );
    expect(run(root, "src/app.mjs", ["de", "th"], true)).toMatchObject({
      namespaces: { greet: { locales: ["de", "en", "th"] }, shop: { locales: ["de", "en"] } },
      rendered: {
        de: "Hallo Ada | Dein Warenkorb | Hier ist nichts",
        th: "สวัสดี Ada | Your cart | Nothing here",
      },
    });
  }, 40_000);

  it("with the hook: the default locale first, then another (the order does not matter)", () => {
    const root = fixtureCopy("node-ns-app");
    expect(run(root, "src/app.mjs", ["en", "de"], true)).toMatchObject({
      rendered: {
        en: "Hello Ada | Your cart | Nothing here",
        de: "Hallo Ada | Dein Warenkorb | Hier ist nichts",
      },
    });
  }, 40_000);

  it("without the hook: the default locale's words, in every locale", () => {
    const root = fixtureCopy("node-ns-app");
    expect(run(root, "src/app.mjs", ["de", "th"], false)).toMatchObject({
      // No ids of the project: each import is the words of `defineMessages` (`#<n>`).
      namespaces: { greet: { locales: [] }, shop: { locales: [] } },
      rendered: {
        de: "Hello Ada | Your cart | Nothing here",
        th: "Hello Ada | Your cart | Nothing here",
      },
    });
  }, 40_000);

  it("with the hook: a route's code outside components reads its words with no preload", () => {
    const root = fixtureCopy("node-ns-app");
    // Each locale a cold request's: the loader's words load in it before the loader runs.
    expect(run(root, "src/routes.mjs", ["th", "de", "en"], true)).toEqual({
      th: "สวัสดี Ada",
      de: "Hallo Ada",
      en: "Hello Ada",
      head: "Dein Warenkorb",
      sent: ["de"],
    });
  }, 40_000);
});

describe.skipIf(!built)("node: a workspace package (vite-ns-workspace)", () => {
  it("with the hook: the app's, the kit's and the kit's own imports are handles per locale", () => {
    const web = path.join(workspaceCopy(), "apps/web");
    expect(run(web, "src/node.mjs", ["de"], true)).toEqual({
      namespaces: {
        home: { id: "apps/web:home", locales: ["de", "en"] },
        forms: { id: "packages/kit:forms", locales: ["de", "en"] },
        sameForms: true,
      },
      words: "Registrieren | E-Mail-Adresse | Gib deine E-Mail-Adresse ein",
    });
  }, 40_000);

  it("without the hook: the default locale's words", () => {
    const web = path.join(workspaceCopy(), "apps/web");
    expect(run(web, "src/node.mjs", ["de"], false)).toMatchObject({
      namespaces: { home: { locales: [] }, forms: { locales: [] }, sameForms: true },
      words: "Sign up | Email address | Enter your email",
    });
  }, 40_000);
});
