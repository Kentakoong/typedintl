/**
 * Micro-benchmark of the error registry's hot reads: `registry.codes[code]`, `client.from()`,
 * `errorFacts()`, `toRegistryJson()` and building a registry. Not part of the library comparison and not committed
 * to `results/`; run it by hand:
 *
 *   pnpm --filter @typedintl/benchmarks errors [path to a built @typedintl/core dist, e.g. an older release]
 */
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
// The module is chosen at run time (the built dist of an older release can stand in), so only the
// members this script calls are typed, and the ones an older release lacks are optional.
interface Registry {
  codes: Record<string, unknown>;
}
interface Client {
  from(wire: unknown): unknown;
}
interface Errors {
  p: { string(): unknown };
  defineErrors(input: unknown): Registry;
  createErrorClient(registry: Registry, options: unknown): Client;
  toRegistryJson?: (registry: Registry) => unknown;
  errorFacts?: (registry: Registry, code: string) => unknown;
}
const load = async (sub: string): Promise<Partial<Errors>> =>
  root === undefined
    ? import(`@typedintl/core/${sub}`)
    : import(pathToFileURL(path.join(path.resolve(root), "dist", sub, "index.js")).href);
const errors = (await load("errors")) as Errors;
let facts: Partial<Errors> = errors;
try {
  facts = await load("errors/registry");
} catch {
  /* an older release has no registry subpath */
}

const CODES = 1100;
const input = () => {
  const codes: Record<string, unknown> = {};
  for (let i = 0; i < CODES; i += 1) {
    codes[`room.code_${i}`] = {
      status: 400 + (i % 90),
      surface: "field",
      params: { n: errors.p.string() },
    };
  }
  return { name: "bench", version: "1.0.0", domains: ["room"], codes };
};
const intl = { getLocale: () => "en", has: () => false, t: (k: string) => k };

function best(label: string, runs: number, fn: () => unknown): number {
  let min = Infinity;
  for (let r = 0; r < runs; r += 1) {
    const start = performance.now();
    fn();
    min = Math.min(min, performance.now() - start);
  }
  console.log(`${label.padEnd(40)} ${min.toFixed(2)} ms`);
  return min;
}

const registry = errors.defineErrors(input());
const keys = Object.keys(registry.codes);
let sink = 0;
best("registry.codes[code], 5e6 reads", 9, () => {
  for (let i = 0; i < 5_000_000; i += 1)
    sink += registry.codes[keys[i % keys.length]!] === undefined ? 0 : 1;
});
const client = errors.createErrorClient(registry, { intl, validate: false });
const wire = { code: "room.code_7", status: 407, params: { n: "x" } };
best("client.from(), 300k calls", 9, () => {
  for (let i = 0; i < 300_000; i += 1) sink += client.from(wire) === undefined ? 0 : 1;
});
const { errorFacts } = facts;
if (typeof errorFacts === "function") {
  best("errorFacts(), 1e6 lookups", 9, () => {
    for (let i = 0; i < 1_000_000; i += 1)
      sink += errorFacts(registry, keys[i % keys.length]!) === undefined ? 0 : 1;
  });
}
const { toRegistryJson } = errors;
if (typeof toRegistryJson === "function") {
  best("toRegistryJson(registry), x20", 9, () => {
    for (let i = 0; i < 20; i += 1) sink += JSON.stringify(toRegistryJson(registry)).length;
  });
}
best("defineErrors + first codes read, x200", 9, () => {
  for (let i = 0; i < 200; i += 1) sink += Object.keys(errors.defineErrors(input()).codes).length;
});
if (sink < 0) console.log(sink);
