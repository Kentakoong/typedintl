/** The benchmark stages, and where each one's numbers live in `results/latest.json`. */
export const STAGES = [
  "runtime",
  "size",
  "memory",
  "typecheck",
  "typecost",
  "firstload",
  "hydration",
] as const;
export type Stage = (typeof STAGES)[number];

/** Stages that need every library's catalogs, workers and output check. */
export const LIBRARY_STAGES: readonly Stage[] = ["runtime", "size", "memory", "typecheck"];

/** The results field each stage fills. */
export const STAGE_FIELDS = {
  runtime: "runtime",
  size: "sizes",
  memory: "memory",
  typecheck: "typecheck",
  typecost: "typecost",
  firstload: "firstload",
  hydration: "hydration",
} as const satisfies Record<Stage, string>;

export const isStage = (name: string): name is Stage =>
  (STAGES as readonly string[]).includes(name);

/**
 * The machine a stage ran on, its load and how long it took. Every table comes from one stage, so
 * from one machine; different stages may come from different machines (the release runs each
 * stage group on its own runner).
 */
export interface StageRun {
  date: string;
  cpu: string;
  cores: number;
  memoryGiB: number;
  platform: string;
  node: string;
  loadAverageAtStart: number[];
  loadAverageAtEnd: number[];
  durationSec: number;
}
