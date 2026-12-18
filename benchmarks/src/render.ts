/**
 * `pnpm --filter @typedintl/benchmarks report`: regenerate the README tables and charts from
 * `results/latest.json` without re-running the benchmarks (for example after changing a chart).
 */
import { join } from "node:path";
import { readJson, RESULTS } from "./paths.ts";
import { type Results, writeReadme } from "./report.ts";

const write = !process.argv.includes("--check");
writeReadme(readJson<Results>(join(RESULTS, "latest.json")), write);
process.stderr.write(
  write
    ? "[bench] Updated tables and charts\n"
    : "[bench] Tables and charts match results/latest.json\n",
);
