import type { IRPart } from "@typedintl/core/syntax/icu";
import { languageOf } from "./message-text.js";

/**
 * CLDR plural categories a locale defines, and which of them stand for a finite set of whole
 * numbers (English `one` is exactly 1, Arabic `zero` exactly 0). An exact `=N` branch is chosen
 * before the category, so a category whose numbers all have `=N` branches can never be picked.
 *
 * Both are read from `Intl.PluralRules`: the exact sets are found by probing, never from a locale
 * list. Computed once per locale and type.
 */

export type PluralType = "cardinal" | "ordinal";

export interface LocalePluralCategories {
  /** Every category this runtime's ICU data defines for the type, `other` included. */
  readonly categories: readonly string[];
  /**
   * The categories a catalog must write: `categories` less the ones only newer CLDR data has
   * (see `NEWER_CLDR_CATEGORIES`). A missing one falls back to `other`, so leaving it out is right
   * on a runtime without it and harmless on one with it.
   */
  readonly required: readonly string[];
  /** Categories some runtime defines for the locale: `categories` plus the newer-only ones. */
  readonly accepted: readonly string[];
  /**
   * Categories that only ever match the listed whole numbers, by category. A category matching a
   * fraction (French `one` takes 1.5) or a repeating pattern (Russian `one` takes 1, 21, 31, …)
   * is absent.
   */
  readonly exact: ReadonlyMap<string, readonly number[]>;
  /** `false` when the locale tag is invalid, so `categories` is a stand-in, not CLDR's list. */
  readonly known: boolean;
}

/** Whole numbers whose categories are collected; a hit at or above it means the set repeats. */
const EXACT_LIMIT = 1000;
/**
 * Probes that disqualify a category: a hit there means it is not a short list of small whole
 * numbers. `% 10` and `% 100` rules repeat in 1000-1099, `% 1000000` rules at 1000000 and up,
 * and the fractions catch rules on fraction digits (`v`, `f`, `t`) or on `i` alone.
 */
const PERIOD_PROBES: readonly number[] = [
  ...Array.from({ length: 100 }, (_, i) => EXACT_LIMIT + i),
  ...Array.from({ length: 100 }, (_, i) => 1_000_000 + i),
];
const FRACTIONS: readonly number[] = [0.01, 0.1, 0.2, 0.25, 0.5, 0.9];
const FRACTION_BASES = 110;

const cache = new Map<string, LocalePluralCategories>();

const FALLBACK: LocalePluralCategories = {
  categories: ["other"],
  required: ["other"],
  accepted: ["other"],
  exact: new Map(),
  known: false,
};

/**
 * Categories that newer CLDR data (Node 26, CLDR 49) added to a language and that Node 22 and 24
 * do not have, by `type:language`. The check runs on the developer's Node but the app may ship on
 * another, so these are neither demanded (older data has no such branch to pick) nor reported as
 * impossible (newer data does). Add a row when a new Node adds a category to a language.
 */
const NEWER_CLDR_CATEGORIES: Readonly<Record<string, readonly string[]>> = {
  "cardinal:vi": ["one"],
  "ordinal:es": ["one"],
  "ordinal:af": ["few"],
  "ordinal:bg": ["one", "two", "few"],
};

/** The slice of `Intl.PluralRules` the probe reads (so tests can pass fixed categories). */
export interface PluralRulesLike {
  select(count: number): string;
  resolvedOptions(): { pluralCategories: readonly string[] };
}

/** Probe `rules` for `locale` and `type`: categories, the required subset and exact sets. */
export function probePluralRules(
  rules: PluralRulesLike,
  locale: string,
  type: PluralType,
): LocalePluralCategories {
  const categories = rules.resolvedOptions().pluralCategories;
  const newer = NEWER_CLDR_CATEGORIES[`${type}:${languageOf(locale)}`] ?? [];
  const required = categories.filter((cat) => !newer.includes(cat));
  const accepted = [...categories, ...newer.filter((cat) => !categories.includes(cat))];
  const hits = new Map<string, number[]>();
  for (let count = 0; count < EXACT_LIMIT; count++) {
    const category = rules.select(count);
    const list = hits.get(category);
    if (list === undefined) hits.set(category, [count]);
    else list.push(count);
  }
  const unbounded = new Set<string>(["other"]);
  for (const count of PERIOD_PROBES) unbounded.add(rules.select(count));
  for (let base = 0; base < FRACTION_BASES; base++) {
    for (const fraction of FRACTIONS) unbounded.add(rules.select(base + fraction));
  }
  const exact = new Map<string, readonly number[]>();
  for (const [category, numbers] of hits) {
    if (!unbounded.has(category)) exact.set(category, numbers);
  }
  return { categories, required, accepted, exact, known: true };
}

/** The locale's plural categories for `type`, with their exact whole-number sets (cached). */
export function localePluralCategories(locale: string, type: PluralType): LocalePluralCategories {
  const cacheKey = `${type}:${locale}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  let result: LocalePluralCategories;
  try {
    result = probePluralRules(new Intl.PluralRules(locale, { type }), locale, type);
    // A code the host has no data for (`jp`, `cn`) silently gets the host's own rules: not CLDR's.
    if (Intl.PluralRules.supportedLocalesOf([locale]).length === 0) {
      result = { ...result, known: false };
    }
  } catch {
    result = FALLBACK;
  }
  cache.set(cacheKey, result);
  return result;
}

/**
 * Languages whose nouns stay singular after a number ("1 dosya", "5 dosya" in Turkish), so a plain
 * count beside a noun is correct though CLDR gives them `one` and `other`: Turkish and the Turkic
 * languages near it, Hungarian and Georgian.
 */
const SINGULAR_AFTER_NUMBERS: ReadonlySet<string> = new Set([
  "tr",
  "az",
  "kk",
  "ky",
  "uz",
  "tk",
  "hu",
  "ka",
]);

/** Whether `locale`'s nouns stay singular after a cardinal number (see above). */
export const singularAfterNumbers = (locale: string): boolean =>
  SINGULAR_AFTER_NUMBERS.has(languageOf(locale));

/**
 * Whether exact branches make `category` unreachable: every count (`count - offset` selects the
 * category, counts not negative) has its own `=count` branch. Categories use the absolute value,
 * so with an offset the counts below it count too (`offset:1` and `=0` reach English `one`).
 */
export function coveredByExactCases(
  info: LocalePluralCategories,
  category: string,
  cases: ReadonlySet<string>,
  offset: number,
): boolean {
  const numbers = info.exact.get(category);
  if (numbers === undefined || numbers.length === 0) return false;
  for (const count of numbers) {
    if (!cases.has(`=${count + offset}`)) return false;
    const below = offset - count;
    if (below >= 0 && !cases.has(`=${below}`)) return false;
  }
  return true;
}

/* Plain arguments printed beside a word: the `count-without-plural` heuristic and `plural-parity`. */

/** Argument names that, written as a plain number beside a noun, usually count something. */
const COUNT_NAME_RE = /^(?:count|max|min|total|n|num)$|[a-z\d]Count$/u;

/**
 * A word right after the value: at most one space, then a letter. The ordinal indicators `º` and
 * `ª` (Italian, Spanish, Portuguese `{n}º`) are letters to Unicode but part of the number here.
 */
const WORD_AFTER_RE = /^[ \u00A0]?((?![ºª])\p{L}[\p{L}\p{M}]*)/u;
/** A word right before the value: a letter, then at most one space (a `:` or `,` ends the label). */
const WORD_BEFORE_RE = /(?![ºª])\p{L}[ \u00A0]?$/u;

/**
 * Words after a number that are no counted noun: units (`{size} MB`), and words that qualify the
 * number or the list (`{n} more`, `{n} or less`, `{n} done`).
 */
const NOT_A_NOUN = new Set([
  "h",
  "hr",
  "hrs",
  "min",
  "mins",
  "sec",
  "secs",
  "mb",
  "kb",
  "gb",
  "tb",
  "px",
  "ms",
  "usd",
  "eur",
  "gbp",
  "thb",
  "jpy",
  "x",
  "th",
  "st",
  "nd",
  "rd",
  "more",
  "less",
  "fewer",
  "or",
  "of",
  "and",
  "to",
  "found",
  "done",
  "failed",
  "active",
  "off",
]);

/**
 * English words after a count that are no counted noun, read by `count-without-plural` in
 * English only (`plural-parity` still reads `{count} minutes` in French as a plain count): time
 * units, which `hand-formatted-value` reports, prepositions (`{n} in stock`) and adjectives
 * (`{n} new`, `{n} unpaid`).
 */
const ENGLISH_QUALIFIERS: ReadonlySet<string> = new Set([
  "minute",
  "minutes",
  "hour",
  "hours",
  "second",
  "seconds",
  "percent",
  "in",
  "on",
  "at",
  "per",
  "out",
  "left",
  "new",
  "unread",
  "open",
  "complete",
  "incomplete",
  "unpaid",
  "overdue",
  "due",
  "total",
  "online",
  "offline",
  "available",
  "remaining",
]);

/**
 * An English participle (`selected`, `trialing`, `outdated`): it says what the counted things
 * are, so it takes no plural. Read in English only: Dutch and Swedish nouns end in `-ing` too.
 */
const PARTICIPLE_RE = /^[a-z]{3,}(?:ed|ing)$/u;

/** English nouns that end like a participle: after a count they are counted, so need a plural. */
const ING_ED_NOUNS: ReadonlySet<string> = new Set([
  "beginning",
  "being",
  "booking",
  "breed",
  "building",
  "ceiling",
  "clothing",
  "creed",
  "drawing",
  "duckling",
  "earring",
  "ending",
  "evening",
  "feeling",
  "filing",
  "finding",
  "heading",
  "holding",
  "hundred",
  "listing",
  "meeting",
  "morning",
  "offering",
  "opening",
  "painting",
  "posting",
  "pudding",
  "rating",
  "reading",
  "recording",
  "saving",
  "screening",
  "seed",
  "setting",
  "sibling",
  "speed",
  "spring",
  "steed",
  "string",
  "swing",
  "thing",
  "warning",
  "wedding",
  "wing",
]);

/** Whether `word`, after a count in `locale`, says what the counted things are, not what they are. */
const isQualifierAfter = (locale: string, word: string): boolean => {
  if (languageOf(locale) !== "en") return false;
  const lower = word.toLowerCase();
  return ENGLISH_QUALIFIERS.has(lower) || (PARTICIPLE_RE.test(word) && !ING_ED_NOUNS.has(lower));
};

/** Parts that print a value, so a word between two of them is a joiner (`{n} of {total}`). */
const isValuePart = (part: IRPart | undefined): boolean =>
  part !== undefined &&
  (part.type === "var" || part.type === "format" || part.type === "match" || part.type === "pound");

interface WalkOptions {
  /** Also a word right before the value counts as beside it. */
  readonly before: boolean;
  /** Read inside `plural` and `selectordinal` branches too. */
  readonly inPlural: boolean;
}

/** The counted word right after the value, if there is one. */
function wordAfter(parts: readonly IRPart[], index: number): string | undefined {
  const next = parts[index + 1];
  if (next?.type !== "text") return undefined;
  const word = WORD_AFTER_RE.exec(next.value);
  const text = word?.[1];
  if (word === null || text === undefined || NOT_A_NOUN.has(text.toLowerCase())) return undefined;
  // "{n} of {total}": a word with a value right behind it is a joiner, not a counted noun.
  const rest = next.value.slice(word[0].length);
  return /^[ \u00A0]*$/u.test(rest) && isValuePart(parts[index + 2]) ? undefined : text;
}

function wordBefore(parts: readonly IRPart[], index: number): boolean {
  const prev = parts[index - 1];
  return prev?.type === "text" && WORD_BEFORE_RE.test(prev.value);
}

/** A plain value beside a word: its name, and the word after it (`""` for a word before it). */
export interface BareCount {
  readonly name: string;
  readonly word: string;
}

function collectBesideWord(parts: readonly IRPart[], opts: WalkOptions, out: BareCount[]): void {
  parts.forEach((part, index) => {
    if (part.type === "match") {
      if (part.kind === "select" || opts.inPlural) {
        for (const branch of Object.values(part.cases)) collectBesideWord(branch, opts, out);
      }
      return;
    }
    if (part.type === "tag") {
      collectBesideWord(part.children, opts, out);
      return;
    }
    const plainNumber =
      part.type === "var" ||
      (part.type === "format" && part.kind === "number" && (part.style ?? "") === "");
    if (!plainNumber) return;
    const after = wordAfter(parts, index);
    if (after !== undefined) out.push({ name: part.name, word: after });
    else if (opts.before && wordBefore(parts, index)) out.push({ name: part.name, word: "" });
  });
}

function pluralNamesIn(parts: readonly IRPart[], out: Set<string>): void {
  for (const part of parts) {
    if (part.type === "match") {
      if (part.kind !== "select") out.add(part.name);
      for (const branch of Object.values(part.cases)) pluralNamesIn(branch, out);
    } else if (part.type === "tag") pluralNamesIn(part.children, out);
  }
}

/**
 * Names of arguments a message prints as a plain value (`{count}`, `{n, number}`) directly next
 * to a word, on either side (`{count} Artikel`, `Artikel {count}`), outside the units and
 * qualifiers of `NOT_A_NOUN`. A word after a `:` or `,` is a label, not beside the value.
 */
export function plainArgsBesideWord(parts: readonly IRPart[]): ReadonlySet<string> {
  const out: BareCount[] = [];
  collectBesideWord(parts, { before: true, inPlural: true }, out);
  return new Set(out.map(({ name }) => name));
}

/**
 * Count-like arguments (`count`, `max`, `min`, `total`, `n`, `num`, `fooCount`) a message prints
 * as a plain number with a word right after them (`{count} items`, `Up to {max} characters`),
 * each with that word. Not read: the word before a number (`Page {n}`), plural and selectordinal
 * branches, and an argument that has a `plural` or `selectordinal` anywhere in the message.
 */
export function bareCountArgs(parts: readonly IRPart[]): readonly BareCount[] {
  const found: BareCount[] = [];
  collectBesideWord(parts, { before: false, inPlural: false }, found);
  const counts = found.filter(({ name }) => COUNT_NAME_RE.test(name));
  if (counts.length === 0) return [];
  const plural = new Set<string>();
  pluralNamesIn(parts, plural);
  return counts.filter(({ name }) => !plural.has(name));
}

/**
 * The names of `counts` read as counted nouns in `locale` (English participles and qualifiers left
 * out).
 */
export const countedNames = (counts: readonly BareCount[], locale: string): Set<string> =>
  new Set(counts.filter(({ word }) => !isQualifierAfter(locale, word)).map(({ name }) => name));
