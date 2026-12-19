/**
 * SVG charts for README.md, generated from the same results as the tables (so they never drift).
 * Every chart is written twice, for GitHub's light and dark themes, and embedded with
 * `<picture>`. Static images cannot have tooltips, so every mark carries its value as a label
 * and the tables below the charts are the full data view.
 *
 * Colour follows the data-viz method: the runtime grid is one sequential hue (blue, light to
 * dark by speed relative to the fastest library in each scenario); the bar charts use emphasis
 * (typedintl in the accent blue, every other library in one grey). Both pairs were run through
 * the palette validator against GitHub's page colours (#ffffff and #0d1117).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "./adapters/index.ts";
import { ROOT, writeFile } from "./paths.ts";
import type { Results } from "./report.ts";
import { SCENARIOS } from "./scenarios.ts";

export type Theme = "light" | "dark";

interface Tokens {
  ink: string;
  ink2: string;
  muted: string;
  grid: string;
  axis: string;
  accent: string;
  accentSoft: string;
  other: string;
  otherSoft: string;
  /** Sequential blue ramp, slowest to fastest. */
  ramp: readonly string[];
  na: string;
}

const TOKENS: Record<Theme, Tokens> = {
  light: {
    ink: "#0b0b0b",
    ink2: "#52514e",
    muted: "#898781",
    grid: "#e1e0d9",
    axis: "#c3c2b7",
    accent: "#2a78d6",
    accentSoft: "#9ec5f4",
    other: "#898781",
    otherSoft: "#d6d5ce",
    ramp: [
      "#cde2fb",
      "#b7d3f6",
      "#9ec5f4",
      "#86b6ef",
      "#6da7ec",
      "#5598e7",
      "#3987e5",
      "#2a78d6",
      "#256abf",
      "#1c5cab",
      "#184f95",
      "#104281",
      "#0d366b",
    ],
    na: "#f0efec",
  },
  dark: {
    ink: "#f0efec",
    ink2: "#c3c2b7",
    muted: "#898781",
    grid: "#2c2c2a",
    axis: "#383835",
    accent: "#3987e5",
    accentSoft: "#1c5cab",
    other: "#898781",
    otherSoft: "#4a4945",
    // On a dark page the slowest cells recede toward the surface and the fastest are brightest.
    ramp: [
      "#0d366b",
      "#104281",
      "#184f95",
      "#1c5cab",
      "#256abf",
      "#2a78d6",
      "#3987e5",
      "#5598e7",
      "#6da7ec",
      "#86b6ef",
      "#9ec5f4",
      "#b7d3f6",
      "#cde2fb",
    ],
    na: "#262624",
  },
};

const FONT = `system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif`;

/** Short row names for charts (the tables keep the full labels). */
const SHORT: Record<string, string> = {
  "typedintl-namespaces": "typedintl · namespaces",
  "typedintl-simple": "typedintl · simple",
  "typedintl-messages": "typedintl · messagesOf",
  "typedintl-icu": "typedintl · ICU",
  "typedintl-icu-precompiled": "typedintl · ICU precompiled",
  i18next: "i18next",
  "i18next-icu": "i18next + ICU",
  formatjs: "@formatjs/intl",
  "formatjs-precompiled": "@formatjs/intl precompiled",
  "use-intl": "use-intl",
  lingui: "Lingui",
  paraglide: "Paraglide JS",
  "typesafe-i18n": "typesafe-i18n",
  rosetta: "rosetta",
};

const COLUMN: Record<(typeof SCENARIOS)[number], string> = {
  simple: "simple",
  nested: "nested",
  interpolation: "interp.",
  plural: "plural",
  select: "select",
  numberDate: "num+date",
  rich: "rich text",
  missing: "fallback",
  switchLocale: "switch",
  coldStart: "cold start",
};

const isTypedintl = (id: string): boolean => id.startsWith("typedintl");
const name = (id: string): string => SHORT[id] ?? id;

const esc = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const ops = (n: number): string =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)}B`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
      : n >= 1e3
        ? `${(n / 1e3).toFixed(0)}K`
        : n.toFixed(0);

/** Relative luminance (WCAG), to pick black or white text on a filled cell. */
function luminance(hex: string): number {
  const channel = (i: number): number => {
    const value = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
const inkOn = (fill: string): string => (luminance(fill) > 0.28 ? "#0b0b0b" : "#ffffff");

function frame(width: number, height: number, title: string, desc: string, body: string): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d" font-family='${FONT}'>`,
    `<title id="t">${esc(title)}</title>`,
    `<desc id="d">${esc(desc)}</desc>`,
    body,
    `</svg>`,
    "",
  ].join("\n");
}

function heading(t: Tokens, title: string, subtitle: string): string {
  return [
    `<text x="0" y="20" font-size="17" font-weight="600" fill="${t.ink}">${esc(title)}</text>`,
    `<text x="0" y="42" font-size="12.5" fill="${t.ink2}">${esc(subtitle)}</text>`,
  ].join("\n");
}

/** A typedintl row marker: a short accent bar left of the label. */
const marker = (t: Tokens, y: number, h: number): string =>
  `<rect x="0" y="${y}" width="3" height="${h}" rx="1.5" fill="${t.accent}"/>`;

/**
 * Library × scenario grid. Each cell is labelled with ops/s; its shade is the speed relative to
 * the fastest library in that scenario, on a log scale over four decades.
 */
export function runtimeHeatmap(r: Results, theme: Theme): string {
  const t = TOKENS[theme];
  const libs = ADAPTERS.filter((id) => id in r.runtime);
  const labelW = 196;
  const cellW = 66;
  const cellH = 30;
  const gap = 2;
  const top = 92;
  const width = labelW + SCENARIOS.length * cellW + 4;
  const best = new Map<string, number>();
  for (const s of SCENARIOS) {
    let max = 0;
    for (const id of libs) {
      const cell = r.runtime[id]?.[s];
      if (cell?.status === "ok" && cell.opsPerSec !== undefined)
        max = Math.max(max, cell.opsPerSec);
    }
    best.set(s, max);
  }
  const parts: string[] = [
    heading(
      t,
      "Runtime speed by scenario",
      "Calls per second (higher is better). Darker cells are closer to the fastest library in that column.",
    ),
  ];
  // Column headers.
  SCENARIOS.forEach((s, col) => {
    const x = labelW + col * cellW + cellW / 2;
    parts.push(
      `<text x="${x}" y="${top - 10}" font-size="12" fill="${t.ink2}" text-anchor="middle">${esc(COLUMN[s])}</text>`,
    );
  });
  libs.forEach((id, row) => {
    const y = top + row * cellH;
    const ours = isTypedintl(id);
    if (ours) parts.push(marker(t, y + 7, cellH - gap - 14));
    parts.push(
      `<text x="${ours ? 10 : 0}" y="${y + cellH / 2 + 3}" font-size="12.5" font-weight="${ours ? 600 : 400}" fill="${t.ink}">${esc(name(id))}</text>`,
    );
    SCENARIOS.forEach((s, col) => {
      const x = labelW + col * cellW;
      const cell = r.runtime[id]?.[s];
      const w = cellW - gap;
      const h = cellH - gap;
      if (cell?.status !== "ok" || cell.opsPerSec === undefined) {
        parts.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${t.na}"/>`,
          `<text x="${x + w / 2}" y="${y + h / 2 + 4}" font-size="11" fill="${t.muted}" text-anchor="middle">${cell?.status === "na" ? "n/a" : "✗"}</text>`,
        );
        return;
      }
      const rel = cell.opsPerSec / (best.get(s) ?? cell.opsPerSec);
      const level = Math.min(1, Math.max(0, 1 + Math.log10(rel) / 4));
      const fill = t.ramp[Math.round(level * (t.ramp.length - 1))] ?? t.ramp[0] ?? "#888";
      const winner = rel >= 0.999;
      parts.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${fill}"><title>${esc(`${name(id)} · ${COLUMN[s]}: ${ops(cell.opsPerSec)} ops/s (${(rel * 100).toFixed(rel < 0.1 ? 1 : 0)}% of the fastest)`)}</title></rect>`,
        `<text x="${x + w / 2}" y="${y + h / 2 + 4}" font-size="11.5" font-weight="${winner ? 700 : 500}" fill="${inkOn(fill)}" text-anchor="middle">${ops(cell.opsPerSec)}</text>`,
      );
    });
  });
  // Legend: the ramp with its meaning.
  const ly = top + libs.length * cellH + 22;
  const step = 22;
  parts.push(
    `<text x="0" y="${ly + 11}" font-size="12" fill="${t.ink2}">Share of the fastest in each column</text>`,
  );
  const lx = 230;
  t.ramp.forEach((fill, i) => {
    parts.push(
      `<rect x="${lx + i * step}" y="${ly}" width="${step - 2}" height="14" rx="3" fill="${fill}"/>`,
    );
  });
  const end = lx + t.ramp.length * step;
  parts.push(
    `<text x="${lx}" y="${ly + 30}" font-size="11" fill="${t.muted}">≤ 0.01%</text>`,
    `<text x="${lx + (t.ramp.length * step) / 2}" y="${ly + 30}" font-size="11" fill="${t.muted}" text-anchor="middle">1%</text>`,
    `<text x="${end - 2}" y="${ly + 30}" font-size="11" fill="${t.muted}" text-anchor="end">100% (fastest, bold)</text>`,
    `<rect x="${end + 24}" y="${ly}" width="20" height="14" rx="3" fill="${t.na}"/>`,
    `<text x="${end + 50}" y="${ly + 11}" font-size="12" fill="${t.ink2}">n/a: not supported</text>`,
  );
  const height = ly + 44;
  return frame(
    width,
    height,
    "Runtime speed by scenario",
    `Calls per second for ${libs.length} i18n libraries across ${SCENARIOS.length} scenarios. The tables in the README hold the same numbers.`,
    parts.join("\n"),
  );
}

interface BarRow {
  id: string;
  /** Main value (drawn solid). */
  value: number;
  /** Optional second segment stacked after the main one (drawn lighter). */
  extra?: number;
}

interface BarSpec {
  title: string;
  subtitle: string;
  rows: BarRow[];
  format: (n: number) => string;
  /** Legend for stacked charts: [solid, light]. */
  segments?: readonly [string, string];
}

/** A path for a bar with 4px rounded corners on its right (data) end only. */
function bar(x: number, y: number, w: number, h: number, fill: string, roundEnd: boolean): string {
  if (w <= 0) return "";
  const r = roundEnd ? Math.min(4, w, h / 2) : 0;
  return `<path d="M${x},${y}h${w - r}${r ? `a${r},${r} 0 0 1 ${r},${r}` : ""}v${h - 2 * r}${r ? `a${r},${r} 0 0 1 -${r},${r}` : ""}h-${w - r}z" fill="${fill}"/>`;
}

/** Horizontal bars, best (smallest) first, typedintl in the accent colour and the rest in grey. */
export function barChart(spec: BarSpec, theme: Theme): string {
  const t = TOKENS[theme];
  const rows = [...spec.rows].sort((a, b) => a.value + (a.extra ?? 0) - (b.value + (b.extra ?? 0)));
  const labelW = 196;
  const rowH = 26;
  const barH = 14;
  const top = spec.segments ? 96 : 70;
  const width = 820;
  const valueText = (row: BarRow): string =>
    row.extra !== undefined && row.extra > 0
      ? `${spec.format(row.value)} + ${spec.format(row.extra)}`
      : spec.format(row.value + (row.extra ?? 0));
  // Leave room after the longest bar for its value label (about 7px per character at 12px).
  const max = Math.max(...rows.map((row) => row.value + (row.extra ?? 0)));
  const widest = rows.reduce((a, b) => (b.value + (b.extra ?? 0) === max ? b : a));
  const plotW = width - labelW - 12 - valueText(widest).length * 7;
  const scale = (n: number): number => (n / max) * plotW;
  const parts: string[] = [heading(t, spec.title, spec.subtitle)];
  if (spec.segments) {
    const [solid, light] = spec.segments;
    parts.push(
      `<rect x="0" y="58" width="14" height="10" rx="2" fill="${t.ink2}"/>`,
      `<text x="20" y="67" font-size="12" fill="${t.ink2}">${esc(solid)}</text>`,
      `<rect x="${32 + solid.length * 6.4}" y="58" width="14" height="10" rx="2" fill="${t.otherSoft}"/>`,
      `<text x="${52 + solid.length * 6.4}" y="67" font-size="12" fill="${t.ink2}">${esc(light)}</text>`,
    );
  }
  // Recessive gridlines at quarter steps.
  for (let q = 1; q <= 4; q++) {
    const x = labelW + (plotW * q) / 4;
    parts.push(
      `<line x1="${x}" y1="${top - 6}" x2="${x}" y2="${top + rows.length * rowH - 6}" stroke="${t.grid}" stroke-width="1"/>`,
    );
  }
  parts.push(
    `<line x1="${labelW}" y1="${top - 6}" x2="${labelW}" y2="${top + rows.length * rowH - 6}" stroke="${t.axis}" stroke-width="1"/>`,
  );
  rows.forEach((row, i) => {
    const y = top + i * rowH;
    const ours = isTypedintl(row.id);
    const solid = ours ? t.accent : t.other;
    const light = ours ? t.accentSoft : t.otherSoft;
    if (ours) parts.push(marker(t, y - 1, barH + 2));
    parts.push(
      `<text x="${ours ? 10 : 0}" y="${y + barH - 3}" font-size="12.5" font-weight="${ours ? 600 : 400}" fill="${t.ink}">${esc(name(row.id))}</text>`,
    );
    const w1 = scale(row.value);
    const w2 = scale(row.extra ?? 0);
    const hasExtra = w2 > 0;
    parts.push(bar(labelW, y, Math.max(1, hasExtra ? w1 - 1 : w1), barH, solid, !hasExtra));
    // A 2px gap separates the stacked segments.
    if (hasExtra) parts.push(bar(labelW + w1 + 1, y, Math.max(1, w2 - 1), barH, light, true));
    const label = valueText(row);
    parts.push(
      `<text x="${labelW + w1 + w2 + 6}" y="${y + barH - 3}" font-size="12" font-weight="${ours ? 600 : 400}" fill="${t.ink2}">${esc(label)}</text>`,
    );
  });
  const height = top + rows.length * rowH + 6;
  return frame(
    width,
    height,
    spec.title,
    `${spec.subtitle} The tables in the README hold the same numbers.`,
    parts.join("\n"),
  );
}

const kb = (bytes: number): string => `${(bytes / 1000).toFixed(1)} kB`;
const mib = (bytes: number): string => `${(bytes / 2 ** 20).toFixed(1)} MiB`;
const ms = (n: number): string => `${Math.round(n)} ms`;

/** Every chart, as `[file stem, svg factory]`, for the results that are present. */
function charts(r: Results): [string, (theme: Theme) => string][] {
  const out: [string, (theme: Theme) => string][] = [];
  if (Object.keys(r.runtime).length > 0) out.push(["runtime", (theme) => runtimeHeatmap(r, theme)]);
  if (Object.keys(r.sizes).length > 0) {
    out.push([
      "bundle",
      (theme) =>
        barChart(
          {
            title: "Bundle size (gzip, lower is better)",
            subtitle:
              "esbuild, minified. The library with three messages, plus the cost of 200 messages in 2 locales.",
            rows: Object.entries(r.sizes).map(([id, s]) => ({
              id,
              value: s.runtime.gzip,
              extra: Math.max(0, s.full.gzip - s.runtime.gzip),
            })),
            format: kb,
            segments: ["library", "200 messages × 2 locales"],
          },
          theme,
        ),
    ]);
  }
  if (Object.keys(r.memory).length > 0) {
    out.push([
      "memory",
      (theme) =>
        barChart(
          {
            title: "Retained memory (lower is better)",
            subtitle: "Heap held after formatting every message once: 5,000 messages × 2 locales.",
            rows: Object.entries(r.memory).map(([id, m]) => ({ id, value: m.afterFormat })),
            format: mib,
          },
          theme,
        ),
    ]);
  }
  if (Object.keys(r.typecheck).length > 0) {
    out.push([
      "typecheck",
      (theme) =>
        barChart(
          {
            title: "Type-checking cost (lower is better)",
            subtitle: "Extra tsc time for a 2,000-key typed catalog with one call per key.",
            rows: Object.entries(r.typecheck).map(([id, c]) => ({ id, value: c.delta })),
            format: ms,
          },
          theme,
        ),
    ]);
  }
  const typecost = r.typecost;
  if (typecost !== undefined) {
    const forms = { namespaces: "namespace modules", catalog: "one typed catalog" } as const;
    const rows = (["namespaces", "catalog"] as const).flatMap((form) =>
      (["7", "5.9"] as const).flatMap((version) => {
        const cell = typecost.cells[form][version];
        return cell === undefined
          ? []
          : [
              {
                id: `typedintl · ${forms[form]} · TS ${version}`,
                value: cell.checkMs,
                extra: Math.max(0, cell.totalMs - cell.checkMs),
              },
            ];
      }),
    );
    out.push([
      "typecost",
      (theme) =>
        barChart(
          {
            title: "Type cost of namespaced catalogs (lower is better)",
            subtitle: `tsc on ${typecost.shape.namespaces} namespaces × ${typecost.shape.keys} keys × ${typecost.shape.locales} locales, TypeScript 7 and 5.9.`,
            rows,
            format: (n) => `${(n / 1000).toFixed(2)} s`,
            segments: ["check", "rest of the total"],
          },
          theme,
        ),
    ]);
  }
  return out;
}

/** Writes `charts/<name>-<theme>.svg` and returns the README markdown that embeds them. */
export function writeCharts(r: Results, write = true): string[] {
  const lines: string[] = [];
  for (const [stem, render] of charts(r)) {
    for (const theme of ["light", "dark"] as const) {
      const file = join(ROOT, "charts", `${stem}-${theme}.svg`);
      const svg = render(theme);
      if (write) writeFile(file, svg);
      else if (!existsSync(file) || readFileSync(file, "utf8").replaceAll("\r\n", "\n") !== svg) {
        throw new Error(`Stale ${file}. Run pnpm --filter @typedintl/benchmarks report`);
      }
    }
    lines.push(
      "<picture>",
      `  <source media="(prefers-color-scheme: dark)" srcset="charts/${stem}-dark.svg">`,
      `  <img alt="${esc(ALT[stem] ?? stem)}" src="charts/${stem}-light.svg" width="100%">`,
      "</picture>",
      "",
    );
  }
  return lines;
}

const ALT: Record<string, string> = {
  runtime:
    "Runtime speed of each library in each scenario, as a heatmap labelled with calls per second",
  bundle: "Bundle size of each library and of 200 messages in 2 locales, gzip, as horizontal bars",
  memory: "Retained memory after formatting 10,000 messages, as horizontal bars",
  typecheck: "Extra tsc time for a 2,000-key typed catalog, as horizontal bars",
  typecost:
    "tsc check and total time for namespace modules and one typed catalog, on TypeScript 7 and 5.9, as horizontal bars",
};
