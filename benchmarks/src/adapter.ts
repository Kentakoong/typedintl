import type { ScaleMessage } from "./messages.ts";
import type { CatalogSet } from "./paths.ts";
import type { ScenarioId } from "./scenarios.ts";

/** A timed function: returns the formatted string (checked against `EXPECTED` before timing). */
export type Case = () => string;
export type Cases = Partial<Record<ScenarioId, Case>>;

export interface ScaleInstance {
  /** Whatever must stay reachable: catalogs, instances. */
  readonly retain: unknown;
  /** Format every key once in en and once in de; returns the total length (keeps work alive). */
  readonly formatAll: () => number;
}

export interface Adapter {
  readonly id: string;
  readonly label: string;
  /** npm packages whose installed versions are reported. */
  readonly packages: readonly string[];
  /** How a scenario is done when it is not the library's own API (footnotes in the report). */
  readonly notes?: Partial<Record<ScenarioId, string>>;
  /** Why a scenario is N/A for this library. */
  readonly na?: Partial<Record<ScenarioId, string>>;
  cases(): Promise<Cases>;
  /** Load a scale catalog set (both locales) the way the library would in an app. */
  scale(set: CatalogSet, messages: readonly ScaleMessage[]): Promise<ScaleInstance>;
}

/** Sum of string lengths, so formatted results cannot be optimized away. */
export function lengthOf(value: unknown): number {
  return typeof value === "string" ? value.length : String(value).length;
}
