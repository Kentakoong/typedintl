/**
 * Namespace hydration scaling: the time `hydrateNamespaces(i18n, { en: ids })` takes to load 1,000
 * and 4,000 namespaces whose modules are already in memory, as in the core test "loading namespaces
 * costs time linear in their number". Each sample is a fresh process (the registry of namespaces is
 * global to a realm) that hydrates 200 namespaces first, so the timed run is not the first.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { build } from "esbuild";
import { GEN, ROOT } from "./paths.ts";
import { RESULT_MARKER } from "./worker.ts";

export const HYDRATION_COUNTS = [1000, 4000] as const;
const SAMPLES = 5;

/** The worker: namespaces defined as the plugin defines them, then one timed hydration. */
const WORKER = `
import { defineI18n, defineMessages } from "@typedintl/core";
import { defineNamespace, hydrateNamespaces, namespaces } from "@typedintl/core/namespace";

let apps = 0;
async function hydrate(count) {
  apps += 1;
  const handles = [];
  const ids = [];
  for (let index = 0; index < count; index++) {
    const id = \`app\${apps}/n\${index}\`;
    const words = { title: \`n\${index}\` };
    handles.push(defineNamespace(id, { en: () => Promise.resolve({ default: defineMessages(words) }) }));
    ids.push(id);
  }
  const i18n = defineI18n({ load: namespaces(), locales: ["en"] });
  const started = performance.now();
  await hydrateNamespaces(i18n, { en: ids });
  const ms = performance.now() - started;
  const last = i18n.intl.t.scope(handles[count - 1])("title");
  if (last !== \`n\${count - 1}\`) throw new Error(\`namespace n\${count - 1} did not load: \${last}\`);
  return ms;
}
await hydrate(200);
const ms = await hydrate(Number(process.argv[2]));
process.stdout.write(${JSON.stringify(RESULT_MARKER)} + JSON.stringify({ ms }) + "\\n");
`;

const workerFile = join(GEN, "workers", "hydration.mjs");

export interface HydrationCell {
  /** Fastest sample, milliseconds. */
  best: number;
  median: number;
  samples: number[];
}

export type HydrationResults = Record<string, HydrationCell>;

function sample(count: number): number {
  const result = spawnSync(process.execPath, [workerFile, String(count)], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, NODE_ENV: "production" },
  });
  const line = result.stdout?.split("\n").find((candidate) => candidate.startsWith(RESULT_MARKER));
  if (result.status !== 0 || line === undefined) {
    throw new Error(`hydration worker ${count} failed:\n${(result.stderr ?? "").slice(-2000)}`);
  }
  return (JSON.parse(line.slice(RESULT_MARKER.length)) as { ms: number }).ms;
}

export async function measureHydration(log: (line: string) => void): Promise<HydrationResults> {
  await build({
    stdin: { contents: WORKER, resolveDir: join(ROOT, "src"), sourcefile: "hydration-worker.mjs" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    packages: "external",
    outfile: workerFile,
    logLevel: "warning",
  });
  const samples: Record<number, number[]> = {};
  for (let run = 0; run < SAMPLES; run++) {
    const order = run % 2 === 0 ? [...HYDRATION_COUNTS] : [...HYDRATION_COUNTS].reverse();
    for (const count of order) (samples[count] ??= []).push(sample(count));
    log(`hydration run ${run + 1}/${SAMPLES}`);
  }
  return Object.fromEntries(
    HYDRATION_COUNTS.map((count) => {
      const list = samples[count] ?? [];
      const sorted = [...list].sort((a, b) => a - b);
      return [
        String(count),
        { best: sorted[0] ?? 0, median: sorted[sorted.length >> 1] ?? 0, samples: list },
      ];
    }),
  );
}
