import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// Real runs of the built CLI (`pnpm build` first, as CI does): webpack through `withTypedintl`'s
// loader, and Node through `--import @typedintl/cli/register`. The fixture's default-locale catalog
// default-exports `defineMessages(...)`, so its import is a namespace that loads German on demand.

/** Runs Node.js with `args` and returns its standard output (failing on a non-zero exit). */
function node(args: readonly string[], cwd: string): string {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 30_000 });
  if (result.status !== 0) throw new Error(`node ${args.join(" ")} failed:\n${result.stderr}`);
  return result.stdout;
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const dist = path.join(import.meta.dirname, "../../dist");
const fixture = path.join(import.meta.dirname, "../fixtures/namespace-app");
const built = existsSync(path.join(dist, "next.js")) && existsSync(path.join(dist, "register.js"));
const expected = { de: "Hallo Ada", en: "Hello Ada" };

interface Stats {
  hasErrors(): boolean;
  toString(options: object): string;
}
interface Compiler {
  run(callback: (error: Error | null, stats?: Stats) => void): void;
  close(callback: () => void): void;
}
type Webpack = (config: object) => Compiler;

/** The webpack Next.js ships (the repository's Next.js example installs it). */
function nextWebpack(): Webpack | undefined {
  const example = path.join(import.meta.dirname, "../../../../examples/nextjs-app-router");
  try {
    const require = createRequire(path.join(example, "package.json"));
    const bundle: unknown = require("next/dist/compiled/webpack/bundle5.js");
    const exported: unknown =
      typeof bundle === "function" ? Reflect.apply(bundle, undefined, []) : 0;
    const webpack: unknown = isObject(exported) ? Reflect.get(exported, "webpack") : undefined;
    if (typeof webpack !== "function") return undefined;
    return (config) => {
      const compiler: unknown = Reflect.apply(webpack, undefined, [config]);
      if (!isObject(compiler)) throw new TypeError("webpack() returned no compiler");
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- webpack's compiler, typed by the fields used here
      return compiler as Compiler;
    };
  } catch {
    return undefined;
  }
}

const webpack = nextWebpack();
const outDirs: string[] = [];

afterAll(() => {
  for (const dir of outDirs) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!built || webpack === undefined)("withTypedintl: namespaces under webpack", () => {
  it("compiles an import of a namespace module to a handle that loads each locale", async () => {
    const plugin: unknown = await import(path.join(dist, "next.js"));
    const withTypedintl: unknown = isObject(plugin) ? Reflect.get(plugin, "withTypedintl") : 0;
    if (typeof withTypedintl !== "function")
      throw new TypeError("dist/next.js has no withTypedintl");
    const make: unknown = Reflect.apply(withTypedintl, undefined, [{}, { root: fixture }]);
    if (typeof make !== "function") throw new TypeError("withTypedintl() returned no function");
    const nextConfig: unknown = await Reflect.apply(make, undefined, [
      "phase-production-build",
      { defaultConfig: {} },
    ]);
    if (!isObject(nextConfig)) throw new TypeError("no Next.js config");
    const out = mkdtempSync(path.join(tmpdir(), "typedintl-webpack-ns-"));
    outDirs.push(out);
    const base = {
      mode: "production",
      target: "node",
      context: fixture,
      entry: "./src/app.mjs",
      output: { path: out, filename: "main.cjs", chunkFilename: "[name].cjs" },
      optimization: { minimize: false },
      devtool: false,
    };
    const configure: unknown = Reflect.get(nextConfig, "webpack");
    if (typeof configure !== "function") throw new TypeError("webpack() is missing");
    const configured: unknown = Reflect.apply(configure, undefined, [base, { isServer: true }]);
    if (!isObject(configured)) throw new TypeError("webpack() returned no config");
    const compiler = webpack?.(configured);
    const stats = await new Promise<Stats | undefined>((resolve, reject) => {
      compiler?.run((error, result) => {
        compiler.close(() => {
          if (error === null) resolve(result);
          else reject(error);
        });
      });
    });
    expect(stats?.toString({ all: false, errors: true }) ?? "").not.toMatch(/error/iu);
    expect(stats?.hasErrors()).toBe(false);
    // One chunk per locale: the German words load on demand, not with the entry.
    const chunks = readdirSync(out).filter((name) => name !== "main.cjs");
    expect(
      chunks.some((name) => readFileSync(path.join(out, name), "utf8").includes("Hallo")),
    ).toBe(true);
    expect(readFileSync(path.join(out, "main.cjs"), "utf8")).not.toContain("Hallo");
    expect(JSON.parse(node([path.join(out, "main.cjs")], out))).toEqual(expected);
  }, 60_000);
});

describe.skipIf(!built)("node --import @typedintl/cli/register", () => {
  const app = path.join(fixture, "src/app.mjs");

  it("resolves an import of a namespace module to a handle that loads each locale", () => {
    // `--import` takes a URL: a Windows path would read as one with the scheme `d:`.
    const register = pathToFileURL(path.join(dist, "register.js")).href;
    expect(JSON.parse(node(["--import", register, app], fixture))).toEqual(expected);
  }, 40_000);

  it("without the hook, the handle carries the default locale only", () => {
    expect(JSON.parse(node([app], fixture))).toEqual({ de: "Hello Ada", en: "Hello Ada" });
  }, 40_000);
});
