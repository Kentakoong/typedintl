import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const TSC = join(ROOT, "node_modules/typescript/bin/tsc");

/** `tsc --extendedDiagnostics` counters of one program. */
export interface TscStats {
  readonly instantiations: number;
  /** Check time in seconds. */
  readonly checkTime: number;
}

/** A catalog of `sections × keys` messages, nested (`s0.k1`) or flat (`s0_k1`). */
export function syntheticCatalog(
  sections: number,
  keys: number,
  message: (section: number, key: number) => string,
  flat: boolean,
): { readonly source: string; readonly keyOf: (section: number, key: number) => string } {
  const entries: Record<string, string | Record<string, string>> = {};
  for (let section = 0; section < sections; section++) {
    const nested: Record<string, string> = {};
    for (let key = 0; key < keys; key++) {
      if (flat) entries[`s${section}_k${key}`] = message(section, key);
      else nested[`k${key}`] = message(section, key);
    }
    if (!flat) entries[`s${section}`] = nested;
  }
  return {
    source: `export const en = ${JSON.stringify(entries)} as const;\n`,
    keyOf: (section, key) => (flat ? `s${section}_k${key}` : `s${section}.k${key}`),
  };
}

/**
 * Type-checks `files` (name → source) as one program against typedintl's sources, using the repo's
 * compiler options. Throws on type errors.
 */
export function tscStats(files: Readonly<Record<string, string>>): TscStats {
  const dir = mkdtempSync(join(tmpdir(), "typedintl-tsc-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: join(ROOT, "tsconfig.base.json"),
        compilerOptions: {
          noEmit: true,
          declaration: false,
          declarationMap: false,
          sourceMap: false,
          typeRoots: [join(ROOT, "node_modules/@types")],
          types: ["node"],
        },
        files: [
          ...Object.keys(files),
          join(ROOT, "packages/typedintl/src/env.d.ts"),
          join(ROOT, "packages/typedintl/src/providers/env.d.ts"),
        ],
      }),
    );
    const output = execFileSync(
      process.execPath,
      [TSC, "-p", join(dir, "tsconfig.json"), "--extendedDiagnostics", "--pretty", "false"],
      { encoding: "utf8" },
    );
    return {
      instantiations: Number(/Instantiations:\s+(\d+)/u.exec(output)?.[1]),
      checkTime: Number(/Check time:\s+([\d.]+)s/u.exec(output)?.[1]),
    };
  } catch (error) {
    const stdout: unknown =
      typeof error === "object" && error !== null ? Reflect.get(error, "stdout") : undefined;
    const out = typeof stdout === "string" ? stdout : String(error);
    throw new Error(`tsc failed:\n${out.slice(0, 2000)}`, { cause: error });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
