import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

// The development param check and the default `missing` as each mode ships them: a production
// bundle (no check left, "" for a miss), a browser in development (bundlers replace NODE_ENV but
// define no `process`: the key for a miss), and plain Node on the built package.

const shared = fileURLToPath(new URL("../../../shared/src/index.ts", import.meta.url));

/** An app that renders a miss, a fallback and a bad param, and records what it heard. */
const APP = `
const warnings = [];
console.warn = (message) => { warnings.push(String(message)); };
const reasons = [];
const intl = createIntl({
  defaultLocale: "en",
  locales: { en: { count: "{n, plural, one {# item} other {# items}}" }, fr: {} },
  locale: "fr",
  syntax: icuSyntax,
  onMissing: (event) => { reasons.push(event.reason ?? (event.fallbackLocale ? "fallback" : "miss")); },
});
globalThis.result = {
  missing: intl.t("gone"),
  main: intl.t("count", { n: 1 }),
  bad: intl.t("count", { n: "two" }),
  warnings: warnings.length,
  reasons,
};`;

/** What `APP` reports. */
interface AppResult {
  readonly missing: string;
  readonly main: string;
  readonly bad: string;
  readonly warnings: number;
  readonly reasons: readonly string[];
}

const isResult = (value: unknown): value is AppResult =>
  typeof value === "object" && value !== null && "missing" in value;

/**
 * `APP` bundled from src for a browser, with `NODE_ENV` defined as bundlers do, or (`undefined`)
 * left as written: esbuild would otherwise define it for a browser build by itself.
 */
async function bundle(nodeEnv: "production" | "development" | undefined) {
  const result = await build({
    stdin: {
      contents: `import { createIntl } from "../../src/core/index.ts";
        import { icuSyntax } from "../../src/syntax/icu/index.ts";
        ${APP}`,
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
    metafile: true,
    minify: nodeEnv !== "development",
    define: {
      "process.env.NODE_ENV":
        nodeEnv === undefined ? "process.env.NODE_ENV" : JSON.stringify(nodeEnv),
      __TYPEDINTL_VERSION__: '"0.0.0"',
    },
    alias: { "@typedintl/shared": shared },
  });
  const code = result.outputFiles[0]?.text ?? "";
  // The modules that put bytes in the output (a module tree-shaken away is listed with none).
  const inputs = Object.values(result.metafile.outputs).flatMap((output) =>
    Object.entries(output.inputs)
      .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
      .map(([file]) => file),
  );
  return { code, inputs };
}

/** Runs a browser bundle where no `process` exists, as a page does. */
function runInPage(code: string): AppResult {
  const context: Record<string, unknown> = { console: { warn: () => undefined } };
  context["globalThis"] = context;
  runInNewContext(code, context);
  const value = context["result"];
  if (!isResult(value)) throw new TypeError("the app reported nothing");
  return value;
}

describe("runtime safety in a production bundle", () => {
  it("drops the param check whole, and renders no raw key", async () => {
    const { code, inputs } = await bundle("production");
    expect(inputs.filter((file) => file.endsWith("core/params-check.ts"))).toEqual([]);
    for (const text of [
      "cannot check",
      "invalid-param",
      "paramKinds",
      "strictParams",
      "uncheckedParams",
    ]) {
      expect(code).not.toContain(text);
    }
    // No `typeof process` test is left behind by the new guards.
    expect(code.match(/typeof process=="object"/gu)).toBeNull();
    expect(runInPage(code)).toEqual({
      missing: "",
      main: "1 item",
      bad: "# items",
      warnings: 0,
      reasons: ["miss", "fallback", "fallback"],
    });
  });
});

describe("runtime safety in a browser in development (NODE_ENV replaced, no `process`)", () => {
  it("shows the key for a miss, as 0.5.0 did", async () => {
    const { code } = await bundle("development");
    const result = runInPage(code);
    expect(result.missing).toBe("gone");
    expect(result.main).toBe("1 item");
  });
});

describe("runtime safety in a browser bundle nothing defined NODE_ENV in (no `process`)", () => {
  it("counts as production, as form errors do: no raw key for a miss", async () => {
    const { code } = await bundle(undefined);
    expect(code).toContain("process.env.NODE_ENV");
    const result = runInPage(code);
    expect(result.missing).toBe("");
    expect(result.main).toBe("1 item");
  });
});

/** Whether a `deno` binary runs here (CI runners have none; a local run proves the real thing). */
const hasDeno = ((): boolean => {
  try {
    execFileSync("deno", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const built = existsSync(fileURLToPath(new URL("../../dist/core/index.js", import.meta.url)));

describe.skipIf(!built)("runtime safety in plain Node, on the built package", () => {
  const packageDir = fileURLToPath(new URL("../..", import.meta.url));
  const run = (nodeEnv: "development" | "production"): AppResult => {
    const env = { ...process.env, NODE_ENV: nodeEnv };
    // The package imports itself by name, through its `exports`, as an installed app would.
    const script = `import { createIntl } from "@typedintl/core";
      import { icuSyntax } from "@typedintl/core/syntax/icu";
      ${APP}
      process.stdout.write(JSON.stringify(globalThis.result));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: packageDir,
      env,
      encoding: "utf8",
    });
    const value: unknown = JSON.parse(out);
    if (!isResult(value)) throw new TypeError("the app reported nothing");
    return value;
  };

  it("checks params and shows the key with NODE_ENV=development", () => {
    const result = run("development");
    expect(result.missing).toBe("gone");
    expect(result.bad).toBe("# items");
    expect(result.warnings).toBe(1);
    expect(result.reasons).toContain("invalid-param");
  });

  it("imports and runs, as production, where reading the environment throws (Deno)", () => {
    // Deno without --allow-env: `process` exists, but reading `NODE_ENV` throws NotCapable.
    const script = `globalThis.Deno = {};
      const env = process.env;
      process.env = new Proxy(env, {
        get: (target, name) => {
          if (name === "NODE_ENV") throw new Error("NotCapable");
          return Reflect.get(target, name);
        },
      });
      const { createIntl } = await import("@typedintl/core");
      const { icuSyntax } = await import("@typedintl/core/syntax/icu");
      await import("@typedintl/core/syntax/i18next");
      await import("@typedintl/core/errors");
      ${APP}
      process.stdout.write(JSON.stringify(globalThis.result));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: packageDir,
      encoding: "utf8",
    });
    const value: unknown = JSON.parse(out);
    // No check, and no raw key: where NODE_ENV cannot be read, the runtime counts as production.
    expect(value).toMatchObject({ missing: "", main: "1 item", bad: "# items", warnings: 0 });
  });

  it.skipIf(!hasDeno)("imports and runs in Deno, with and without --allow-env", () => {
    const script = `const { createIntl } = await import("@typedintl/core");
      const { icuSyntax } = await import("@typedintl/core/syntax/icu");
      await import("@typedintl/core/syntax/i18next");
      await import("@typedintl/core/errors");
      ${APP}
      console.log(JSON.stringify(globalThis.result));`;
    for (const flags of [[], ["--allow-env"]]) {
      const out = execFileSync(
        "deno",
        ["eval", "--no-prompt", "--node-modules-dir=manual", ...flags, script],
        { cwd: packageDir, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
      );
      const value: unknown = JSON.parse(out);
      expect(value).toMatchObject({ main: "1 item", bad: "# items", warnings: 0 });
    }
  });

  it("checks nothing and renders no raw key with NODE_ENV=production", () => {
    const result = run("production");
    expect(result).toMatchObject({ missing: "", main: "1 item", bad: "# items", warnings: 0 });
    expect(result.reasons).not.toContain("invalid-param");
  });
});
