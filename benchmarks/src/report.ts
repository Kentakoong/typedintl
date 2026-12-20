import { join } from "node:path";
/** Markdown tables for README.md (between marker comments) and run-to-run rank comparison. */
import { replaceBlock, syncReadmes } from "../../scripts/readme-blocks.ts";
import { ADAPTERS } from "./adapters/index.ts";
import { writeCharts } from "./charts.ts";
import type { FirstLoadResults } from "./firstload.ts";
import type { HydrationResults } from "./hydration.ts";
import { ROOT } from "./paths.ts";
import { SCENARIO_LABELS, SCENARIOS, type ScenarioId } from "./scenarios.ts";
import { type Stage, type StageRun, STAGES } from "./stages.ts";
import { TYPED_LABELS, TYPED_NOTES, UNTYPED_NOTES } from "./typecheck.ts";
import type { TypecostResults } from "./typecost.ts";

interface Cell {
  status: string;
  opsPerSec?: number;
  median?: number;
  p75?: number;
  rme?: number;
  spread?: number;
  reason?: string;
  output?: string;
  expected?: string;
  error?: string;
}
interface Size {
  minified: number;
  gzip: number;
  brotli: number;
}
export interface Results {
  meta: Record<string, unknown> & {
    versions: Record<string, string>;
    /** Each stage's machine, load and duration (absent in results from before stages were split). */
    stages?: Partial<Record<Stage, StageRun>>;
  };
  correctness?: Record<string, unknown> | undefined;
  adapters: Record<
    string,
    {
      label: string;
      packages: readonly string[];
      notes?: Partial<Record<ScenarioId, string>>;
      na?: Partial<Record<ScenarioId, string>>;
    }
  >;
  runtime: Record<string, Partial<Record<ScenarioId, Cell>>>;
  sizes: Record<string, { runtime: Size; full: Size }>;
  memory: Record<string, { afterLoad: number; afterFormat: number }>;
  typecheck: Record<string, { keys10: number; keys2000: number; delta: number }>;
  typecost?: TypecostResults | undefined;
  firstload?: FirstLoadResults | undefined;
  hydration?: HydrationResults | undefined;
}

const SHORT: Record<ScenarioId, string> = {
  simple: "simple",
  nested: "nested",
  interpolation: "interp.",
  plural: "plural",
  select: "select",
  numberDate: "num+date",
  rich: "rich",
  missing: "fallback",
  switchLocale: "switch",
  coldStart: "cold start",
};

const ops = (n: number): string =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`
    : n >= 1e3
      ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K`
      : n.toFixed(0);
const time = (ns: number): string =>
  ns < 1e3
    ? `${ns.toFixed(ns < 100 ? 1 : 0)} ns`
    : ns < 1e6
      ? `${(ns / 1e3).toFixed(2)} µs`
      : `${(ns / 1e6).toFixed(2)} ms`;
const kb = (bytes: number): string => `${(bytes / 1000).toFixed(1)} kB`;
const mib = (bytes: number): string => `${(bytes / 2 ** 20).toFixed(1)} MiB`;
const pct = (n: number): string => `${n.toFixed(1)}%`;
const label = (r: Results, id: string): string => r.adapters[id]?.label ?? id;
const ids = (record: object): string[] => ADAPTERS.filter((id) => id in record);

function bestBy<T>(
  entries: [string, T][],
  score: (t: T) => number,
  lowerIsBetter: boolean,
): string | undefined {
  let best: [string, number] | undefined;
  for (const [id, value] of entries) {
    const s = score(value);
    if (best === undefined || (lowerIsBetter ? s < best[1] : s > best[1])) best = [id, s];
  }
  return best?.[0];
}

function runtimeTables(r: Results): string[] {
  const libs = ids(r.runtime);
  if (libs.length === 0) return [];
  const best: Partial<Record<ScenarioId, string>> = {};
  for (const s of SCENARIOS) {
    const entries = libs.flatMap((id) => {
      const cell = r.runtime[id]?.[s];
      return cell?.status === "ok" && cell.opsPerSec !== undefined
        ? [[id, cell.opsPerSec] as [string, number]]
        : [];
    });
    best[s] = bestBy(entries, (n) => n, false);
  }
  const head = `| Library | ${SCENARIOS.map((s) => SHORT[s]).join(" | ")} |`;
  const sep = `| --- | ${SCENARIOS.map(() => "---:").join(" | ")} |`;
  const rows = libs.map((id) => {
    const cells = SCENARIOS.map((s) => {
      const cell = r.runtime[id]?.[s];
      if (cell === undefined) return "";
      if (cell.status === "na") return "n/a";
      if (cell.status !== "ok" || cell.opsPerSec === undefined) return "✗";
      const text = ops(cell.opsPerSec);
      return best[s] === id ? `**${text}**` : text;
    });
    return `| ${label(r, id)} | ${cells.join(" | ")} |`;
  });
  const out = [
    "### Runtime (operations per second, higher is better)",
    "",
    "Best per-round median of each cell, as calls per second. **Bold** is the fastest in the column; `n/a` means the library has no such feature (reasons below); `✗` would mean the output check failed and the cell was excluded.",
    "",
    head,
    sep,
    ...rows,
    "",
  ];
  for (const s of SCENARIOS) {
    const ok = libs
      .map((id) => [id, r.runtime[id]?.[s]] as const)
      .filter(
        (e): e is readonly [string, Cell & { opsPerSec: number; median: number }] =>
          e[1]?.status === "ok",
      )
      .sort((a, b) => a[1].median - b[1].median);
    if (ok.length === 0) continue;
    const fastest = ok[0]?.[1].median ?? 1;
    out.push(
      `<details><summary>${SCENARIO_LABELS[s]}</summary>`,
      "",
      "| Library | ops/s | median | p75 | ±RME | round spread | vs fastest |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
      ...ok.map(
        ([id, c]) =>
          `| ${label(r, id)} | ${ops(c.opsPerSec)} | ${time(c.median)} | ${time(c.p75 ?? 0)} | ${pct(c.rme ?? 0)} | ${pct(c.spread ?? 0)} | ${(c.median / fastest).toFixed(2)}× |`,
      ),
      "",
      "</details>",
      "",
    );
  }
  return out;
}

function notes(r: Results): string[] {
  const lines: string[] = [];
  for (const id of ADAPTERS) {
    const meta = r.adapters[id];
    if (meta === undefined) continue;
    const parts = [
      ...Object.entries(meta.notes ?? {}).map(([s, note]) => `${SHORT[s as ScenarioId]}: ${note}`),
      ...Object.entries(meta.na ?? {}).map(([s, note]) => `${SHORT[s as ScenarioId]} n/a: ${note}`),
    ];
    if (parts.length > 0) lines.push(`- **${meta.label}**: ${parts.join("; ")}.`);
  }
  return lines.length === 0
    ? []
    : ["How each library does a scenario, where it is not a plain call:", "", ...lines, ""];
}

function sizeTable(r: Results): string[] {
  const libs = ids(r.sizes);
  if (libs.length === 0) return [];
  const entries = libs.map((id) => [id, r.sizes[id]] as [string, { runtime: Size; full: Size }]);
  const bestRuntime = bestBy(entries, (s) => s.runtime.gzip, true);
  const bestFull = bestBy(entries, (s) => s.full.gzip, true);
  const bold = (text: string, yes: boolean): string => (yes ? `**${text}**` : text);
  return [
    "### Bundle size (esbuild, minified; lower is better)",
    "",
    "“Runtime” is the library plus three en messages (simple, interpolated, plural); “+200×2” adds 200 messages in en and de, all formatted. Catalog cost is the gzip difference. 1 kB = 1,000 bytes.",
    "",
    "| Library | runtime min | gzip | brotli | +200×2 min | gzip | brotli | catalog (gzip) |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...entries.map(
      ([id, s]) =>
        `| ${label(r, id)} | ${kb(s.runtime.minified)} | ${bold(kb(s.runtime.gzip), id === bestRuntime)} | ${kb(s.runtime.brotli)} | ${kb(s.full.minified)} | ${bold(kb(s.full.gzip), id === bestFull)} | ${kb(s.full.brotli)} | ${kb(s.full.gzip - s.runtime.gzip)} |`,
    ),
    "",
  ];
}

function memoryTable(r: Results): string[] {
  const libs = ids(r.memory);
  if (libs.length === 0) return [];
  return [
    "### Memory (5,000 messages × 2 locales; lower is better)",
    "",
    "Retained heap (`--expose-gc`, median of 3 processes) after importing the catalogs and creating the instance, and after formatting every message once in both locales (parse caches, compiled formatters).",
    "",
    "| Library | after load | after formatting all |",
    "| --- | ---: | ---: |",
    ...libs.map((id) => {
      const m = r.memory[id];
      return m === undefined
        ? ""
        : `| ${label(r, id)} | ${mib(m.afterLoad)} | ${mib(m.afterFormat)} |`;
    }),
    "",
  ];
}

function typecheckTable(r: Results): string[] {
  const libs = Object.keys(r.typecheck);
  if (libs.length === 0) return [];
  return [
    "### Type-checking (`tsc --noEmit`, TypeScript 7; lower is better)",
    "",
    "Wall-clock median of 3 runs for a 2,000-key catalog with one typed call per key; the 10-key project is the fixed cost (process start, library declarations).",
    "",
    "| Library | 10 keys | 2,000 keys | Δ | typed approach |",
    "| --- | ---: | ---: | ---: | --- |",
    ...libs.map((lib) => {
      const t = r.typecheck[lib];
      const note = TYPED_NOTES[lib as keyof typeof TYPED_NOTES];
      return t === undefined
        ? ""
        : `| ${TYPED_LABELS[lib as keyof typeof TYPED_LABELS] ?? label(r, lib)} | ${t.keys10.toFixed(0)} ms | ${t.keys2000.toFixed(0)} ms | ${t.delta.toFixed(0)} ms | ${note} |`;
    }),
    "",
    `Not typed: ${Object.entries(UNTYPED_NOTES)
      .map(([lib, why]) => `${label(r, lib)} (${why})`)
      .join(", ")}.`,
    "",
  ];
}

const int = (n: number): string => Math.round(n).toLocaleString("en-US");
const seconds = (msValue: number): string => `${(msValue / 1000).toFixed(2)} s`;

const FORM_LABELS: Record<keyof TypecostResults["cells"], string> = {
  namespaces: "namespace modules (`defineMessages` + `TranslationOf`)",
  catalog: 'one typed catalog (`as const` + `LocaleShape`, `t.scope("ns")`)',
};

function typecostTable(r: Results): string[] {
  const c = r.typecost;
  if (c === undefined) return [];
  const { shape } = c;
  const rows: string[] = [];
  for (const version of ["7", "5.9"] as const) {
    const base = c.cells.catalog[version];
    for (const form of ["namespaces", "catalog"] as const) {
      const cell = c.cells[form][version];
      if (cell === undefined) continue;
      const change = base === undefined ? 0 : (cell.checkMs / base.checkMs - 1) * 100;
      const vs =
        base === undefined || form === "catalog"
          ? "—"
          : `${change >= 0 ? "+" : ""}${change.toFixed(0)}%`;
      rows.push(
        `| ${FORM_LABELS[form]} | ${version} | ${seconds(cell.checkMs)} | ${seconds(cell.totalMs)} | ${(cell.memoryKiB / 1024).toFixed(0)} MiB | ${int(cell.instantiations)} | ${vs} |`,
      );
    }
  }
  return [
    "### Type cost of namespaced catalogs (`tsc --noEmit`; lower is better)",
    "",
    `${int(shape.namespaces)} namespaces × ${int(shape.keys)} keys × ${shape.locales} locales (${int(shape.files)} files), the same words in both forms, three typed calls per namespace. Median of 3 runs; check time, total time and memory are \`--extendedDiagnostics\` figures. The last column compares check time with the catalog form on the same TypeScript.`,
    "",
    "| Form | TypeScript | check | total | memory | instantiations | check vs catalog |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
  ];
}

function firstLoadTable(r: Results): string[] {
  const f = r.firstload;
  if (f === undefined) return [];
  return [
    "### App bundle and first load (Vite 8; lower is better)",
    "",
    `A production client build, with the \`typedintl()\` plugin, of an app of ${f.app.namespaces} namespaces in ${f.app.locales} locales and ${f.app.routes} lazy routes; its entry uses two namespaces. Root files are the files a first load needs before anything runs (the entry and its static imports). gzip at zlib's default level.`,
    "",
    "| Root entry (min) | Root entry (gzip) | Root files | JS files in the build |",
    "| ---: | ---: | ---: | ---: |",
    `| ${int(f.entry.minified)} B | ${int(f.entry.gzip)} B | ${f.rootFiles} | ${f.chunks} |`,
    "",
  ];
}

function hydrationTable(r: Results): string[] {
  const h = r.hydration;
  if (h === undefined) return [];
  const entries = Object.entries(h).sort(([a], [b]) => Number(a) - Number(b));
  const first = entries[0];
  const last = entries.at(-1);
  const growth =
    first !== undefined && last !== undefined && first !== last
      ? ` ${int(Number(last[0]))} against ${int(Number(first[0]))} namespaces: ${(last[1].best / first[1].best).toFixed(1)}× the time for ${(Number(last[0]) / Number(first[0])).toFixed(0)}× the namespaces.`
      : "";
  return [
    "### Namespace hydration (lower is better)",
    "",
    `\`hydrateNamespaces(i18n, { en: ids })\` with every namespace module already in memory: the runtime's own cost of loading that many namespaces. Fastest and median of 5 fresh processes.${growth}`,
    "",
    "| Namespaces | fastest | median | per namespace |",
    "| ---: | ---: | ---: | ---: |",
    ...entries.map(
      ([count, cell]) =>
        `| ${int(Number(count))} | ${cell.best.toFixed(1)} ms | ${cell.median.toFixed(1)} ms | ${((cell.best / Number(count)) * 1000).toFixed(1)} µs |`,
    ),
    "",
  ];
}

const host = (m: Record<string, unknown>): string =>
  `${String(m["cpu"])} (${String(m["cores"])} cores, ${String(m["memoryGiB"])} GiB) · ${String(m["platform"])}`;

function metaBlock(r: Results): string[] {
  const m = r.meta;
  const versions = Object.entries(m.versions)
    .map(([name, v]) => `\`${name}@${v}\``)
    .join(", ");
  const stages = STAGES.flatMap((stage) => {
    const run = m.stages?.[stage];
    return run === undefined ? [] : [[stage, run] as const];
  });
  const head =
    Number(m["partials"] ?? 1) <= 1
      ? [
          `Last run: ${String(m["date"]).slice(0, 10)} · ${host(m)} · Node ${String(m["node"])} · typedintl \`${String(m["typedintlCommit"])}\` · ${String(m["rounds"])} rounds · load average ${JSON.stringify(m["loadAverageAtStart"])} → ${JSON.stringify(m["loadAverageAtEnd"])}`,
        ]
      : [
          `Last run: ${String(m["date"]).slice(0, 10)} · typedintl \`${String(m["typedintlCommit"])}\` · ${String(m["rounds"])} rounds. The stages ran on ${String(m["partials"])} machines, every library of a stage on the same one: compare rows within a table, not numbers across tables.`,
          "",
          ...stages.map(
            ([stage, run]) =>
              `- ${stage}: ${host(run as unknown as Record<string, unknown>)} · Node ${run.node} · load average ${JSON.stringify(run.loadAverageAtStart)} → ${JSON.stringify(run.loadAverageAtEnd)} · ${Math.round(run.durationSec)} s`,
          ),
        ];
  return [...head, "", `Versions: ${versions}.`, ""];
}

export function renderResults(r: Results, charts: readonly string[] = []): string {
  return [
    ...metaBlock(r),
    ...charts,
    ...runtimeTables(r),
    ...notes(r),
    ...sizeTable(r),
    ...memoryTable(r),
    ...typecheckTable(r),
    ...typecostTable(r),
    ...firstLoadTable(r),
    ...hydrationTable(r),
  ].join("\n");
}

function renderComparison(r: Results): string {
  const { date, typedintlCommit, rounds, node } = r.meta;
  const lines = [
    `Measured on ${String(date).slice(0, 10)} at \`${typedintlCommit}\` with Node ${node} (${rounds} rounds). Compare rows within a column: each column comes from one machine. A dash means the benchmark has no result for that cell.`,
    "",
    "| Library | Plural calls/s | Interpolation calls/s | Runtime gzip | Extra tsc time, 2,000 keys |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const id of [
    "typedintl-namespaces",
    "typedintl-simple",
    "typedintl-icu",
    "typedintl-icu-precompiled",
    "i18next",
    "use-intl",
    "paraglide",
    "typesafe-i18n",
  ]) {
    if (!(id in r.adapters)) continue;
    const speed = (scenario: ScenarioId): string => {
      const cell = r.runtime[id]?.[scenario];
      return cell?.status === "ok" && cell.opsPerSec !== undefined ? ops(cell.opsPerSec) : "—";
    };
    const size = r.sizes[id]?.runtime;
    const cost = r.typecheck[id];
    lines.push(
      `| ${label(r, id)} | ${speed("plural")} | ${speed("interpolation")} | ${size ? kb(size.gzip) : "—"} | ${cost ? cost.delta.toFixed(0) + " ms" : "—"} |`,
    );
  }
  return lines.join("\n");
}

export function writeReadme(r: Results, write = true): void {
  const charts = writeCharts(r, write);
  const stale = syncReadmes(
    ["README.md", "benchmarks/README.md"],
    (content, file) =>
      file === join(ROOT, "README.md")
        ? replaceBlock(content, file, "bench:results", renderResults(r, charts))
        : replaceBlock(content, file, "comparison", renderComparison(r)),
    write,
  );
  if (!write && stale.length > 0) {
    throw new Error(`Stale ${stale.join(", ")}. Run pnpm --filter @typedintl/benchmarks report`);
  }
}

/** Flips needing more than this gap (in both runs' medians) count as real rank changes. */
const SIGNIFICANT = 0.1;

/**
 * Ranking changes between two result files, for checking run-to-run stability. A pair of
 * libraries counts as flipped only when one was more than 10% faster in one run and slower in
 * the other; neighbours within noise of each other may swap freely.
 */
export function rankChanges(previous: unknown, current: Results): string[] {
  const prev = previous as Partial<Results>;
  const lines: string[] = [];
  const medians = (runtime: Results["runtime"] | undefined, s: ScenarioId): Map<string, number> =>
    new Map(
      Object.entries(runtime ?? {}).flatMap(([id, cells]) => {
        const cell = cells[s];
        return cell?.status === "ok" && cell.median !== undefined
          ? [[id, cell.median] as const]
          : [];
      }),
    );
  for (const s of SCENARIOS) {
    const before = medians(prev.runtime, s);
    const after = medians(current.runtime, s);
    if (before.size === 0) continue;
    const ids = [...after.keys()].filter((id) => before.has(id));
    const flips: string[] = [];
    for (const [i, a] of ids.entries()) {
      for (const b of ids.slice(i + 1)) {
        const ratioBefore = (before.get(a) ?? 0) / (before.get(b) ?? 1);
        const ratioAfter = (after.get(a) ?? 0) / (after.get(b) ?? 1);
        const flipped = ratioBefore < 1 !== ratioAfter < 1;
        const clear =
          Math.abs(Math.log(ratioBefore)) > Math.log1p(SIGNIFICANT) ||
          Math.abs(Math.log(ratioAfter)) > Math.log1p(SIGNIFICANT);
        if (flipped && clear)
          flips.push(`${a} ${ratioBefore.toFixed(2)}→${ratioAfter.toFixed(2)}× ${b}`);
      }
    }
    lines.push(flips.length === 0 ? `rank ${s}: stable` : `rank ${s}: ${flips.join(", ")}`);
  }
  return lines;
}
