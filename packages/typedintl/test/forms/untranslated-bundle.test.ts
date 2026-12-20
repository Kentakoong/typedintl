import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatError } from "../../src/forms/index.js";

const FORMS = fileURLToPath(new URL("../../src/forms/index.ts", import.meta.url));

/** Catalogs as plain translators: the generic message, and one without it. */
const WITH_GENERIC = (key: string): string =>
  key === "validation.invalid" ? "Check this field." : key;
const BARE = (key: string): string => key;

/** What a page shows for an untranslated string, a plain string a schema left as it is. */
function shown(format: typeof formatError): readonly string[] {
  return [format("Required", WITH_GENERIC), format("Required", BARE)];
}

/**
 * `shown` in a browser bundle: esbuild with `define` (as Vite and webpack replace
 * `process.env.NODE_ENV`), run where there is no `process` global.
 */
async function inBrowser(nodeEnv: string | undefined): Promise<readonly string[]> {
  const result = await build({
    stdin: {
      contents: `import { formatError } from ${JSON.stringify(FORMS)};
const translator = (generic) => (key) => (generic && key === "validation.invalid" ? "Check this field." : key);
globalThis.shown = [formatError("Required", translator(true)), formatError("Required", translator(false))];`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    minify: true,
    // Left as written when unset: esbuild would otherwise define it for a browser build itself.
    define: {
      "process.env.NODE_ENV":
        nodeEnv === undefined ? "process.env.NODE_ENV" : JSON.stringify(nodeEnv),
    },
    logLevel: "silent",
  });
  const sandbox: { shown?: readonly string[] } = {};
  const code = result.outputFiles[0]?.text ?? "";
  expect(code.includes("process.env.NODE_ENV")).toBe(nodeEnv === undefined);
  runInNewContext(code, sandbox);
  expect("process" in sandbox).toBe(false);
  return sandbox.shown ?? [];
}

describe("untranslated form errors in a browser bundle", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("follows the NODE_ENV the bundler put in, like the server", async () => {
    const production = await inBrowser("production");
    expect(production).toEqual(["Check this field.", ""]);
    vi.stubEnv("NODE_ENV", "production");
    // The server renders what the browser hydrates: no mismatch.
    expect(shown(formatError)).toEqual(production);

    const development = await inBrowser("development");
    expect(development).toEqual(["Required", "Required"]);
    vi.stubEnv("NODE_ENV", "development");
    expect(shown(formatError)).toEqual(development);
  });

  it("counts a bundle with no NODE_ENV and no process as production", async () => {
    expect(await inBrowser(undefined)).toEqual(["Check this field.", ""]);
  });
});
