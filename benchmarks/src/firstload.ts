/**
 * App bundle and first load: a Vite 8 production build, with the `typedintl()` plugin, of the app
 * in `packages/cli/test/helpers/size-app.ts` (20 namespaces × 12 locales, 6 lazy routes; the same
 * app `vite-size.scale.test.ts` holds to 0.3.1's numbers). Reported: the root entry's size and the
 * files a first load needs before anything runs (the entry and its static imports, from the
 * manifest). Built in a temporary directory whose `node_modules` links this package's.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { typedintl } from "@typedintl/cli/vite";
import { build } from "vite";
import {
  rootFilesOf,
  SIZE_APP_LOCALES,
  SIZE_APP_NAMESPACES,
  SIZE_APP_ROUTES,
  writeSizeApp,
} from "../../packages/cli/test/helpers/size-app.ts";
import { ROOT } from "./paths.ts";

export interface FirstLoadResults {
  app: { namespaces: number; locales: number; routes: number };
  /** Root entry, bytes: minified, and gzip at zlib's default level (as the scale test measures). */
  entry: { minified: number; gzip: number };
  /** Files a first load needs before anything runs (the entry included). */
  rootFiles: number;
  /** Every JavaScript file of the build. */
  chunks: number;
}

function jsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === ".vite" ? [] : jsFiles(path);
    return name.endsWith(".js") ? [path] : [];
  });
}

export async function measureFirstLoad(): Promise<FirstLoadResults> {
  const root = mkdtempSync(join(os.tmpdir(), "typedintl-firstload-"));
  try {
    writeSizeApp(root);
    symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"), "junction");
    const outDir = join(root, "dist");
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      mode: "production",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [typedintl()],
      build: { outDir, emptyOutDir: true, manifest: true },
    });
    const rootFiles = rootFilesOf(
      JSON.parse(readFileSync(join(outDir, ".vite/manifest.json"), "utf8")) as unknown,
    );
    const entry = readFileSync(join(outDir, rootFiles[0] ?? ""));
    // Under the plugin the entry's namespaces name the words files they load per locale.
    if (!/typedintl-\*-[\da-f]{8}\b/u.test(entry.toString("utf8"))) {
      throw new Error("firstload: the entry names no words file; the plugin did not run");
    }
    return {
      app: {
        namespaces: SIZE_APP_NAMESPACES,
        locales: SIZE_APP_LOCALES.length,
        routes: SIZE_APP_ROUTES,
      },
      entry: { minified: entry.length, gzip: gzipSync(entry).length },
      rootFiles: rootFiles.length,
      chunks: jsFiles(outDir).length,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
