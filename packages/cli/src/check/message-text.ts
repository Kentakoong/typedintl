import type { CheckMessageArg } from "@typedintl/core/config";
import type { IRPart } from "@typedintl/core/syntax/icu";
import { compileGlobs } from "../project/source-provider.js";
import type { SyntaxKind } from "../types.js";

/**
 * What the text rules read from a message: the text a reader sees and where the arguments sit in
 * it. ICU messages are read from their parsed parts; simple and i18next ones from the template.
 */

/** Opens an argument in a {@link messageRuns} run: `ARG_OPEN + name + ARG_CLOSE`. */
export const ARG_OPEN = "\uE000";
/** Closes an argument in a {@link messageRuns} run. */
export const ARG_CLOSE = "\uE001";
/** The plural count `#`, as an argument named `#`. */
const POUND_ARG = `${ARG_OPEN}#${ARG_CLOSE}`;

const SIMPLE_PLACEHOLDER_RE = /\{\s*([a-zA-Z0-9_]+)\s*\}/gu;
const I18NEXT_PLACEHOLDER_RE = /\{\{\s*(?:-\s*)?([a-zA-Z0-9_.-]+)\s*(?:,[^}]*)?\}\}/gu;
const SIMPLE_TAG_RE = /<\/?[A-Za-z_][\w-]*\s*\/?>/gu;

/** Every ICU argument with its formatting, in source order (repeats included). */
export function messageArgs(parts: readonly IRPart[]): CheckMessageArg[] {
  const out: CheckMessageArg[] = [];
  const walk = (list: readonly IRPart[]): void => {
    for (const part of list) {
      if (part.type === "var") out.push({ name: part.name, kind: "plain" });
      else if (part.type === "format") {
        out.push({ name: part.name, kind: part.kind, style: part.style });
      } else if (part.type === "match") {
        out.push({ name: part.name, kind: part.kind });
        for (const branch of Object.values(part.cases)) walk(branch);
      } else if (part.type === "tag") walk(part.children);
    }
  };
  walk(parts);
  return out;
}

/**
 * The runs of a parsed ICU message: each is text a reader sees in one piece, with its arguments
 * as `ARG_OPEN name ARG_CLOSE` (a plural's `#` as `#`). Tags are transparent. A `plural` or
 * `select` is an argument where it stands, and each of its branches is a run of its own.
 */
export function icuRuns(parts: readonly IRPart[]): string[] {
  const runs: string[] = [];
  const walk = (list: readonly IRPart[]): string => {
    let run = "";
    for (const part of list) {
      if (part.type === "text") run += part.value;
      else if (part.type === "pound") run += POUND_ARG;
      else if (part.type === "tag") run += walk(part.children);
      else {
        run += `${ARG_OPEN}${part.name}${ARG_CLOSE}`;
        if (part.type === "match") {
          for (const branch of Object.values(part.cases)) runs.push(walk(branch));
        }
      }
    }
    return run;
  };
  runs.unshift(walk(parts));
  return runs.filter((run) => run.length > 0);
}

/** The one run of a simple or i18next template: placeholders as arguments, tags dropped. */
export function templateRuns(template: string, syntax: Exclude<SyntaxKind, "icu">): string[] {
  const placeholder = syntax === "i18next" ? I18NEXT_PLACEHOLDER_RE : SIMPLE_PLACEHOLDER_RE;
  let run = template.replaceAll(placeholder, (_, name: string) => `${ARG_OPEN}${name}${ARG_CLOSE}`);
  if (syntax === "simple") run = run.replaceAll(SIMPLE_TAG_RE, "");
  return run.length === 0 ? [] : [run];
}

const ARG_RE = new RegExp(`${ARG_OPEN}[^${ARG_CLOSE}]*${ARG_CLOSE}`, "gu");

/** The text of runs without their arguments, one trimmed run per line (empty ones left out). */
export const runsText = (runs: readonly string[]): string =>
  runs
    .map((run) => run.replaceAll(ARG_RE, "").trim())
    .filter((line) => line.length > 0)
    .join("\n");

const segmenters = new Map<string, Intl.Segmenter>();
const LETTERS_RE = /\p{L}/gu;

/** URLs, email addresses and markup: the same in every language. */
const NOT_PROSE_RE = /\b[a-z][a-z\d+.-]*:\/\/\S*|[^\s@]+@[^\s@]+|<[^>]*>/giu;
/** A token with a digit, or joined by `-`, `_`, `/`, `.` or `:` (`MATH-A7K9`, `gap-4`, `a.b`). */
const CODE_TOKEN_RE = /^(?=.*[\d_/.:-])\S+$/u;

const scripts = new Map<string, RegExp | undefined>();

/** The scripts a script code stands for: Japanese and Korean mix several. */
const SCRIPT_PARTS: Readonly<Record<string, readonly string[]>> = {
  Jpan: ["Han", "Hiragana", "Katakana"],
  Hans: ["Han"],
  Hant: ["Han"],
  Kore: ["Hangul", "Han"],
  Hanb: ["Han", "Bopomofo"],
};

/**
 * A letter of the script `locale` is written in (`Latn` for `en`, Han or kana for `ja`), or
 * `undefined` when unknown.
 */
function scriptLetter(locale: string): RegExp | undefined {
  if (scripts.has(locale)) return scripts.get(locale);
  let re: RegExp | undefined;
  try {
    const script = new Intl.Locale(locale).maximize().script;
    const parts = script === undefined ? [] : (SCRIPT_PARTS[script] ?? [script]);
    re =
      parts.length === 0
        ? undefined
        : new RegExp(`[${parts.map((part) => `\\p{Script=${part}}`).join("")}]`, "u");
  } catch {
    re = undefined;
  }
  scripts.set(locale, re);
  return re;
}

const HAN_ONLY_RE = /^\p{Script=Han}+$/u;
const CJK_LETTER_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * The words of `text` that read as prose in the language of `locale`: words of two letters or
 * more in its script, leaving out URLs, email addresses, markup and code-like tokens (`gap-4`,
 * `MATH-A7K9`). A name in another script (a Thai address in an English catalog) has none. With
 * `skipHan`, words of Han characters only are left out too: Chinese and Japanese share them.
 */
export function proseWordCount(text: string, locale: string, skipHan = false): number {
  const letter = scriptLetter(locale);
  const prose = text
    .replaceAll(NOT_PROSE_RE, " ")
    .split(/\s+/u)
    .filter((token) => !CODE_TOKEN_RE.test(token.replaceAll(/^\p{P}+|\p{P}+$/gu, "")))
    .join(" ");
  let count = 0;
  for (const segment of segmenterOf(locale).segment(prose)) {
    if (segment.isWordLike !== true) continue;
    const letters = segment.segment.match(LETTERS_RE) ?? [];
    // One CJK character can be a word (`の`, `人`); one Latin letter is an initial or a key.
    if (letters.length < 2 && !(letters.length === 1 && CJK_LETTER_RE.test(segment.segment))) {
      continue;
    }
    if (letter !== undefined && !letters.some((char) => letter.test(char))) continue;
    if (skipHan && HAN_ONLY_RE.test(letters.join(""))) continue;
    count++;
  }
  return count;
}

function segmenterOf(locale: string): Intl.Segmenter {
  let segmenter = segmenters.get(locale);
  if (segmenter === undefined) {
    try {
      segmenter = new Intl.Segmenter(locale, { granularity: "word" });
    } catch {
      segmenter = new Intl.Segmenter("en", { granularity: "word" });
    }
    segmenters.set(locale, segmenter);
  }
  return segmenter;
}

/** The language of a locale code (`ja` of `ja-JP`), lowercased. */
export const languageOf = (locale: string): string =>
  (locale.split(/[-_]/u)[0] ?? "").toLowerCase();

/**
 * `locale` and its shorter forms, most specific first: `zh-Hant-TW`, `zh-Hant`, `zh`. A region
 * alone also yields its script (`zh-TW` gives `zh-Hant`), as CLDR fills it in.
 */
export function localeFallbacks(locale: string): string[] {
  const forms = new Set<string>();
  const add = (tag: string): void => {
    const parts = tag.split(/[-_]/u);
    for (let length = parts.length; length > 0; length--)
      forms.add(parts.slice(0, length).join("-"));
  };
  add(locale);
  try {
    const { language, script } = new Intl.Locale(locale).maximize();
    if (script !== undefined) add(`${language}-${script}`);
  } catch {
    // Not a locale code: its own forms only.
  }
  return [...forms];
}

/** Whether `locale` is one of `languages` (`"de"` covers `de-AT`; a full code matches itself). */
export function localeMatches(locale: string, languages: readonly string[]): boolean {
  const lower = locale.toLowerCase();
  return languages.some((entry) => {
    const want = entry.toLowerCase();
    return lower === want || lower.startsWith(`${want}-`) || lower.startsWith(`${want}_`);
  });
}

/**
 * A key pattern list as `ignoreUnused` reads it: an exact key, a prefix ending in `.` or `*`, or a
 * glob. Returns a test, and which patterns ever matched (for stale-entry findings).
 */
export function keyPatterns(patterns: readonly string[]): {
  readonly matches: (key: string) => string | undefined;
  readonly used: ReadonlySet<string>;
} {
  const compiled = patterns.map((pattern) => ({ pattern, globs: compileGlobs([pattern]) }));
  const used = new Set<string>();
  return {
    matches: (key) => {
      for (const { pattern, globs } of compiled) {
        const hit =
          key === pattern ||
          (pattern.endsWith(".") && key.startsWith(pattern)) ||
          (pattern.endsWith("*") && key.startsWith(pattern.slice(0, -1))) ||
          globs.some((glob) => glob.test(key));
        if (hit) {
          used.add(pattern);
          return pattern;
        }
      }
      return undefined;
    },
    used,
  };
}

// --- hand-formatted-value -----------------------------------------------------------------------

const ARG = `${ARG_OPEN}([^${ARG_CLOSE}]*)${ARG_CLOSE}`;
/** Two arguments joined by a dash or tilde: a range. */
const RANGE_RE = new RegExp(`${ARG}\\s*[-–—~〜]\\s*${ARG}`, "gu");
/**
 * An argument name that holds a moment: `start`, `endDate`, `fromTime`, `until`, `deadlineAt`.
 * A bare `from` or `to` is as often a number (`{from}–{to}`): only a typed date counts then.
 */
const MOMENT_NAME_RE =
  /^(?:start|end|since|until|begin|finish|open|close)(?:s|ed|ing)?(?:_?(?:date|time|at|day|hour))?$|^(?:from|to)_?(?:date|time|day|hour)$|(?:date|time|at)$/iu;
/** A count in the same message: then two dashed arguments are numbers (`{from}–{to} of {total}`). */
const COUNT_NAME_RE = /^(?:total|count|n|num|max|min|size|page|pages)$|count$/iu;
/** A unit abbreviation right after an argument: `{n} min`, `{n}h`, `{n} hrs`. */
const UNIT_AFTER_ARG_RE = new RegExp(
  `${ARG}[ \\u00A0]?(?:h|hr|hrs|min|mins|sec|secs|ms)(?![\\p{L}\\p{N}])`,
  "gu",
);
/** A currency sign beside an argument: `${price}`, `{amount} €`. */
const CURRENCY_SIGN_RE = new RegExp(`\\p{Sc}[ \\u00A0]?${ARG}|${ARG}[ \\u00A0]?\\p{Sc}`, "u");
/**
 * Common currency codes beside an argument: `{amount} USD`, `EUR {amount}`. A short list, so a
 * code that is also a word or a name (`TOP`, `PHP`, `ALL`) is not read as one.
 */
const CURRENCY_CODE = String.raw`(?<![\p{L}\p{N}])(?:USD|EUR|GBP|JPY|CNY|RMB|THB|AUD|CAD|CHF|HKD|SGD|INR|KRW|IDR|VND|MYR|NZD|TWD|BRL|MXN|SEK|NOK|DKK|PLN|ZAR)(?![\p{L}\p{N}])`;
const CURRENCY_CODE_RE = new RegExp(
  `${CURRENCY_CODE}[ \\u00A0]?${ARG}|${ARG}[ \\u00A0]?${CURRENCY_CODE}`,
  "u",
);
/** A literal date: `2024-01-15`, `1/15/2024`, `15.01.2024`. */
const LITERAL_DATE_RE =
  /(?<![\p{N}./-])(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})|\d{1,2}\.\d{1,2}\.\d{4})(?![\p{N}/-])/u;
/**
 * A literal time: `09:30`, `17:00`, `9:30 AM`. A one-digit hour needs am/pm, so a reference
 * (`John 3:16`) is not a time.
 */
const LITERAL_TIME_RE =
  /(?<![\p{N}:.])(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:[ \u00A0]?[AaPp]\.?[Mm]\.?(?!\p{L}))?|(?:1[0-2]|0?[1-9]):[0-5]\d[ \u00A0]?[AaPp]\.?[Mm]\.?(?!\p{L}))(?![\p{N}:])/u;
/** An English clock hour without minutes: `9am`, `9 p.m.` (`am` is a word in German). */
const ENGLISH_HOUR_RE = /(?<![\p{N}:.])(?:1[0-2]|0?[1-9])[ \u00A0]?[AaPp]\.?[Mm]\.?(?!\p{L})/u;
/** A number grouped by hand: `1,000`, `12,500.50`. */
const GROUPED_NUMBER_RE = /(?<![\p{N}.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\p{N},])/u;

const quoted = (match: string): string =>
  `"${match.replaceAll(ARG_RE, (arg) => `{${arg.slice(1, -1)}}`).trim()}"`;

/**
 * Values a message writes by hand that a format argument should render for the locale. Each is a
 * phrase of what was found and what to use instead.
 *
 * @param runs - The message's {@link icuRuns} (or {@link templateRuns}).
 * @param argKinds - How each argument is formatted (`date`, `number`, `plain`), by name.
 * @param locale - The message's locale (`9am` is read as a time in English only).
 */
export function handFormattedValues(
  runs: readonly string[],
  argKinds: ReadonlyMap<string, ReadonlySet<string>>,
  locale: string,
): string[] {
  const found: string[] = [];
  const hasCount = [...argKinds.keys()].some((name) => COUNT_NAME_RE.test(name));
  const isMoment = (name: string): boolean => {
    const kinds = argKinds.get(name);
    if (kinds?.has("date") === true || kinds?.has("time") === true) return true;
    if (kinds !== undefined && [...kinds].some((kind) => kind !== "plain")) return false;
    return MOMENT_NAME_RE.test(name);
  };
  for (const run of runs) {
    for (const match of run.matchAll(RANGE_RE)) {
      const [text, first = "", second = ""] = match;
      if (hasCount || !isMoment(first) || !isMoment(second)) continue;
      found.push(
        `a range ${quoted(text)} built from two values: pass one value formatted as a range (Intl.DateTimeFormat formatRange)`,
      );
    }
    for (const match of run.matchAll(UNIT_AFTER_ARG_RE)) {
      found.push(
        `a unit written after a number, ${quoted(match[0])}: format it with {${match[1] ?? ""}, number, ::unit/…} or pass a formatted duration`,
      );
    }
    found.push(...literalValues(run, languageOf(locale) === "en"));
  }
  return [...new Set(found)];
}

/** Currencies beside an amount, and literal dates, times and grouped numbers, in one run. */
function literalValues(run: string, english: boolean): string[] {
  const found: string[] = [];
  const sign = CURRENCY_SIGN_RE.exec(run) ?? CURRENCY_CODE_RE.exec(run);
  if (sign !== null) {
    found.push(
      `a currency written beside an amount, ${quoted(sign[0])}: format the amount with {amount, number, ::currency/XXX} or pass it formatted`,
    );
  }
  const text = run.replaceAll(ARG_RE, (arg) => (arg === POUND_ARG ? "#" : arg));
  const date = LITERAL_DATE_RE.exec(text);
  if (date !== null) {
    found.push(`a literal date "${date[0]}": pass it as {date, date} so each locale orders it`);
  }
  const time = LITERAL_TIME_RE.exec(text) ?? (english ? ENGLISH_HOUR_RE.exec(text) : null);
  if (time !== null) {
    found.push(
      `a literal time "${time[0].trim()}": pass it as {time, time} so each locale writes its clock`,
    );
  }
  const grouped = GROUPED_NUMBER_RE.exec(text);
  if (grouped !== null) {
    found.push(
      `a number grouped by hand, "${grouped[0]}": pass it as {n, number} so each locale groups it`,
    );
  }
  return found;
}

// --- cjk-latin-spacing --------------------------------------------------------------------------

const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー`;
const LATIN_WORD_THEN_CJK_RE = new RegExp(`[A-Za-z][A-Za-z0-9]*(?=[${CJK}])`, "gu");
const CJK_THEN_LATIN_RE = new RegExp(`(?<=[${CJK}])[A-Za-z]`, "gu");
const ARG_ANY = `${ARG_OPEN}[^${ARG_CLOSE}]*${ARG_CLOSE}`;
const SPACED_NUMBER_RE = new RegExp(
  `[${CJK}][ \\u00A0]+(?:\\d|${ARG_ANY})|(?:\\d|${ARG_ANY})[ \\u00A0]+[${CJK}]`,
  "gu",
);
const TIGHT_NUMBER_RE = new RegExp(
  `[${CJK}](?:\\d|${ARG_OPEN})|(?:\\d|${ARG_CLOSE})[${CJK}]`,
  "gu",
);
const SPACED_LATIN_RE = new RegExp(`[${CJK}][ \\u00A0]+[A-Za-z]|[A-Za-z][ \\u00A0]+[${CJK}]`, "gu");
/** Stands in for an allowed substring: neither CJK nor Latin. */
const NEUTRAL = "\uE002";
const ALLOW_ARG_RE = /\{([^{}]*)\}/gu;

/** Four characters either side of a match, widened so no placeholder is cut. */
function around(run: string, index: number, length: number): string {
  let start = Math.max(0, index - 4);
  let end = Math.min(run.length, index + length + 4);
  const open = run.lastIndexOf(ARG_OPEN, start);
  if (open !== -1 && run.indexOf(ARG_CLOSE, open) >= start) start = open;
  const close = run.indexOf(ARG_CLOSE, end - 1);
  if (close !== -1 && run.lastIndexOf(ARG_OPEN, close) < end) end = close + 1;
  return run.slice(start, end);
}

/** How CJK text meets Latin words, numbers and placeholders. */
export type SpacingStyle = "space" | "words" | "none";

/**
 * Spacing faults between Japanese or Chinese text and Latin words, numbers or placeholders, as
 * phrases with the text around each.
 *
 * @param runs - The message's runs.
 * @param style - `space`: one space beside a Latin word, a number or a placeholder; `words`: one
 * space beside a Latin word, none beside a number or placeholder; `none`: no space beside any.
 * @param allow - Substrings never reported; `{name}` stands for an argument.
 */
export function spacingFaults(
  runs: readonly string[],
  style: SpacingStyle,
  allow: readonly string[],
): string[] {
  const allowed = allow.map((entry) =>
    entry.replaceAll(ALLOW_ARG_RE, (_, name: string) => `${ARG_OPEN}${name}${ARG_CLOSE}`),
  );
  const found = new Set<string>();
  for (const raw of runs) {
    let run = raw;
    for (const entry of allowed) if (entry.length > 0) run = run.replaceAll(entry, NEUTRAL);
    const near = (index: number, length: number): string =>
      quoted(around(run, index, length).replaceAll(NEUTRAL, "…"));
    const report = (re: RegExp, what: string): void => {
      for (const match of run.matchAll(re))
        found.add(`${what} in ${near(match.index, match[0].length)}`);
    };
    if (style === "none") {
      report(SPACED_LATIN_RE, "a space between CJK and Latin text");
      report(SPACED_NUMBER_RE, "a space between CJK text and a number or placeholder");
      continue;
    }
    report(LATIN_WORD_THEN_CJK_RE, "no space after a Latin word");
    report(CJK_THEN_LATIN_RE, "no space before Latin text");
    if (style === "space")
      report(TIGHT_NUMBER_RE, "no space between CJK text and a number or placeholder");
    else report(SPACED_NUMBER_RE, "a space beside a number or placeholder");
  }
  return [...found];
}

// --- key-case -----------------------------------------------------------------------------------

const KEY_CASES = {
  camelCase: /^[a-z][a-zA-Z0-9]*$/u,
  PascalCase: /^[A-Z][a-zA-Z0-9]*$/u,
  snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u,
  "kebab-case": /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u,
} as const;

/** The key-case styles `key-case` accepts. */
export type KeyCase = keyof typeof KEY_CASES;

const INDEX_RE = /^\d+$/u;
/** An i18next plural or ordinal suffix: `_one`, `_ordinal_few`. */
const I18NEXT_PLURAL_SUFFIX_RE = /(?:_ordinal)?_(?:zero|one|two|few|many|other)$/u;
/** An i18next context suffix, before any plural one: `_male`, `_formal`. */
const I18NEXT_CONTEXT_SUFFIX_RE = /_[A-Za-z0-9]+$/u;

/** Whether an i18next key segment (with its plural, ordinal and context suffixes) is in `style`. */
function isI18nextSegmentIn(segment: string, pattern: RegExp): boolean {
  const base = segment.replace(I18NEXT_PLURAL_SUFFIX_RE, "");
  return pattern.test(base) || pattern.test(base.replace(I18NEXT_CONTEXT_SUFFIX_RE, ""));
}

/**
 * The first segment of `localKey` (the key inside its namespace) not written in `style`, with the
 * path up to it; array indexes and i18next plural, ordinal and context suffixes are not read.
 */
export function badKeySegment(
  localKey: string,
  style: KeyCase,
  syntax: SyntaxKind,
): { readonly segment: string; readonly path: string } | undefined {
  const segments = localKey.split(".");
  const pattern = KEY_CASES[style];
  for (const [index, segment] of segments.entries()) {
    if (INDEX_RE.test(segment)) continue;
    const ok =
      syntax === "i18next" && index === segments.length - 1
        ? isI18nextSegmentIn(segment, pattern)
        : pattern.test(segment);
    if (!ok) return { segment, path: segments.slice(0, index + 1).join(".") };
  }
  return undefined;
}
