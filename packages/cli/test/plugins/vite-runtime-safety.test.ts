import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildApp,
  closeServers,
  coreDist,
  fixtureCopy,
  runBuilt,
  serveApp,
} from "../helpers/namespace-build.js";

// The development param check (`strictParams`) and the default `missing` of `createIntl` under each
// Vite major: a production build keeps no check and renders no raw key; dev SSR checks params and
// shows the key; the dev server's browser code reads NODE_ENV as "development" with no `process`
// left to need, so a browser in development shows the key too.

const TIMEOUT = 120_000;

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeServers();
}, TIMEOUT);

/** What the fixture app reports (`globalThis.runtimeSafety`). */
interface AppResult {
  readonly missing: unknown;
  readonly main: unknown;
  readonly bad: unknown;
  readonly warnings: number;
  readonly reasons: readonly string[];
}

const isResult = (value: unknown): value is AppResult =>
  typeof value === "object" && value !== null && "reasons" in value;

/** The built package file that holds `text` (its chunks carry content hashes). */
function distFileWith(text: string): string {
  const dist = path.dirname(path.dirname(coreDist));
  const file = readdirSync(dist).find(
    (name) => name.endsWith(".js") && readFileSync(path.join(dist, name), "utf8").includes(text),
  );
  if (file === undefined) throw new Error(`no built file holds ${text}`);
  return path.join(dist, file);
}

/** Vite's dev-server URL of a file outside the root (`/@fs/C:/…` on Windows). */
const fsUrl = (file: string): string => `/@fs/${file.replaceAll("\\", "/").replace(/^\//u, "")}`;

describe.skipIf(!existsSync(coreDist)).each(["vite", "vite7", "vite6"] as const)(
  "runtime safety under %s",
  (name) => {
    it(
      "build: no param check in the output, and no raw key for a miss",
      async () => {
        // `vite build` as an app runs it (Vitest's NODE_ENV=test would win over the mode).
        vi.stubEnv("NODE_ENV", "production");
        const root = fixtureCopy("vite-runtime-safety");
        const run = await buildApp(root, { name: `safety-${name}`, vite: name });
        const code = [...run.files.values()].join("\n");
        for (const text of ["cannot check", "invalid-param", "paramKinds", "strictParams"]) {
          expect(code).not.toContain(text);
        }
        const result = await runBuilt(run, "main.js", "runtimeSafety");
        expect(result).toEqual({
          missing: "",
          main: "1 item",
          bad: "# items",
          warnings: 0,
          reasons: ["miss", "fallback", "fallback"],
        });
      },
      TIMEOUT,
    );

    it(
      "dev SSR: checks params and shows the key for a miss",
      async () => {
        vi.stubEnv("NODE_ENV", "development");
        const server = await serveApp(name, fixtureCopy("vite-runtime-safety"));
        await server.ssrLoadModule("/src/main.ts");
        const result: unknown = Reflect.get(globalThis, "runtimeSafety");
        Reflect.deleteProperty(globalThis, "runtimeSafety");
        if (!isResult(result)) throw new TypeError("the app reported nothing");
        expect(result).toMatchObject({ missing: "gone", main: "1 item", bad: "# items" });
        expect(result.warnings).toBe(1);
        expect(result.reasons).toContain("invalid-param");
      },
      TIMEOUT,
    );

    it(
      "dev client: the param check runs and a miss shows the key, with no `process`",
      async () => {
        vi.stubEnv("NODE_ENV", "development");
        const server = await serveApp(name, fixtureCopy("vite-runtime-safety"));
        const file = distFileWith("function defaultMissing");
        const served = (await server.transformRequest(fsUrl(file)))?.code ?? "";
        const body = /function defaultMissing\(\) \{[\s\S]*?\n\}/u.exec(served)?.[0] ?? "";
        expect(body).not.toContain("process");
        // Run as a page runs it: no `process` anywhere.
        expect(runInNewContext(`${body}\ndefaultMissing();`, {})).toBe("key");
        // The param check's guard, as the browser reads it: the plugin's `define` reaches the
        // page through `/@vite/env`, so the guard holds with no `process`.
        const formats = (
          await server.transformRequest(fsUrl(distFileWith("function createFormats")))
        )?.code;
        const guard =
          /function createFormats[^{]*\{[^]*?\n\s*if \((.*)\) return createCheckedFormat/u.exec(
            formats ?? "",
          )?.[1];
        expect(guard).toContain("__TYPEDINTL_DEV__");
        const env = (await server.transformRequest("/@vite/env"))?.code ?? "";
        expect(env).toContain('"__TYPEDINTL_DEV__": true');
        expect(runInNewContext(`(${guard ?? "false"})`, { __TYPEDINTL_DEV__: true })).toBe(true);
      },
      TIMEOUT,
    );
  },
);
