import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { build } from "esbuild";
import { ADAPTERS, type AdapterId } from "./adapters/index.ts";
import { GEN, ROOT } from "./paths.ts";
import { RESULT_MARKER } from "./worker.ts";

export const workerFile = (id: AdapterId): string => join(GEN, "workers", `${id}.mjs`);

/**
 * One worker bundle per library: our harness and adapter code bundled, every npm package left
 * external so Node loads the libraries exactly as published (production builds).
 */
export async function bundleWorkers(): Promise<void> {
  for (const id of ADAPTERS) {
    await build({
      stdin: {
        contents: `import adapter from "./adapters/${id}.ts";\nimport { main } from "./worker.ts";\nawait main(adapter);\n`,
        resolveDir: join(ROOT, "src"),
        sourcefile: `worker-${id}.ts`,
        loader: "ts",
      },
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node24",
      packages: "external",
      outfile: workerFile(id),
      logLevel: "warning",
    });
  }
}

/** Run a worker in a fresh process and return its result line. */
export function runWorker<T>(id: AdapterId, args: readonly string[], exposeGc = false): T {
  const result = spawnSync(
    process.execPath,
    [...(exposeGc ? ["--expose-gc"] : []), workerFile(id), ...args],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 180_000,
      env: { ...process.env, NODE_ENV: "production" },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const line = result.stdout?.split("\n").find((candidate) => candidate.startsWith(RESULT_MARKER));
  if (result.status !== 0 || line === undefined) {
    throw new Error(
      `worker ${id} ${args.join(" ")} failed (status ${String(result.status)}${result.signal ? `, ${result.signal}` : ""}):\n${(result.stderr ?? "").slice(-2000)}`,
    );
  }
  return JSON.parse(line.slice(RESULT_MARKER.length)) as T;
}
