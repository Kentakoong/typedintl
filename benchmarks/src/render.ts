/**
 * `pnpm --filter @typedintl/benchmarks report`: regenerate the README tables and charts from
 * `results/latest.json` without re-running the benchmarks (for example after changing a chart).
 *
 * `report --check` only reports drift. `report --merge <dir>` first merges every partial results
 * file under <dir> (each written by a run with BENCH_OUT, see merge.ts) into
 * `results/latest.json`, and logs the rank changes against the results it replaces.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { mergeResults } from "./merge.ts";
import { readJson, RESULTS, writeFile } from "./paths.ts";
import { rankChanges, type Results, writeReadme } from "./report.ts";

const log = (line: string): void => {
  process.stderr.write(`[bench] ${line}\n`);
};
const latest = join(RESULTS, "latest.json");
const write = !process.argv.includes("--check");
const mergeAt = process.argv.indexOf("--merge");

if (mergeAt !== -1) {
  const dir = process.argv[mergeAt + 1];
  if (dir === undefined) throw new Error("--merge needs the directory of the partial results");
  const files = readdirSync(resolve(dir), { recursive: true, encoding: "utf8" })
    .filter((file) => file === "latest.json" || file.endsWith("/latest.json"))
    .sort()
    .map((file) => join(resolve(dir), file));
  log(`merging ${files.length} partial results from ${dir}`);
  const { results, missing } = mergeResults(files.map((file) => readJson<Results>(file)));
  if (missing.length > 0) log(`no partial ran ${missing.join(", ")}: those tables stay empty`);
  const previous = existsSync(latest) ? readJson<unknown>(latest) : undefined;
  writeFile(latest, `${JSON.stringify(results, null, 2)}\n`);
  if (previous !== undefined) for (const line of rankChanges(previous, results)) log(line);
}

writeReadme(readJson<Results>(latest), write);
log(write ? "Updated tables and charts" : "Tables and charts match results/latest.json");
