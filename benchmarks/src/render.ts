/**
 * `pnpm --filter @typedintl/benchmarks report`: regenerate the README tables and charts from
 * `results/latest.json` without re-running the benchmarks (for example after changing a chart).
 */
import { join } from "node:path";
import { readJson, RESULTS } from "./paths.ts";
import { type Results, writeReadme } from "./report.ts";

writeReadme(readJson<Results>(join(RESULTS, "latest.json")));
process.stderr.write("[bench] README.md tables and charts regenerated from results/latest.json\n");
