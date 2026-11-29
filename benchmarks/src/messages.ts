/**
 * One semantic message set, written once per syntax family. Every family says exactly the same
 * thing in en and de; `onlyEn` is deliberately missing from de (the fallback scenario).
 *
 * Families:
 * - icu: ICU MessageFormat (typedintl ICU, @formatjs/intl, use-intl, Lingui, i18next-icu)
 * - simple: typedintl's default `{name}` syntax; plural/select are sub-objects chosen with `t.match`
 * - i18next: `{{name}}`, `_zero/_one/_other` plural keys, `_female/_male` context keys
 * - typesafe: typesafe-i18n's `{name}`, `{{one|other}}` plural and `{x|{a: …}}` switch syntax
 * - paraglide: inlang message format (`{name}`, variants with declarations/selectors/match)
 * - rosetta: `{{name}}` templates, function values for anything beyond interpolation
 */

export type Locale = "en" | "de";
export const LOCALES: readonly Locale[] = ["en", "de"];

// ---------------------------------------------------------------------------------------------
// Scenario catalogs
// ---------------------------------------------------------------------------------------------

export const icu = {
  en: {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    greeting: "Hello {firstName} {lastName}!",
    items: "{count, plural, =0 {No items} one {# item} other {# items}}",
    invite:
      "{gender, select, female {She invited you} male {He invited you} other {They invited you}}",
    payment: "Paid {amount, number, ::currency/EUR} on {date, date, long}",
    terms: "Please read the <b>terms</b> carefully.",
    onlyEn: "This text is only in English",
  },
  de: {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    greeting: "Hallo {firstName} {lastName}!",
    items: "{count, plural, =0 {Keine Artikel} one {# Artikel} other {# Artikel}}",
    invite:
      "{gender, select, female {Sie hat dich eingeladen} male {Er hat dich eingeladen} other {Sie haben dich eingeladen}}",
    payment: "Bezahlt {amount, number, ::currency/EUR} am {date, date, long}",
    terms: "Bitte lies die <b>Bedingungen</b> sorgfältig.",
  },
} as const;

export const simple = {
  en: {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    greeting: "Hello {firstName} {lastName}!",
    items: { zero: "No items", one: "{count} item", other: "{count} items" },
    invite: { female: "She invited you", male: "He invited you", other: "They invited you" },
    payment: "Paid {amount} on {date}",
    terms: "Please read the <b>terms</b> carefully.",
    onlyEn: "This text is only in English",
  },
  de: {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    greeting: "Hallo {firstName} {lastName}!",
    items: { zero: "Keine Artikel", one: "{count} Artikel", other: "{count} Artikel" },
    invite: {
      female: "Sie hat dich eingeladen",
      male: "Er hat dich eingeladen",
      other: "Sie haben dich eingeladen",
    },
    payment: "Bezahlt {amount} am {date}",
    terms: "Bitte lies die <b>Bedingungen</b> sorgfältig.",
  },
} as const;

export const i18next = {
  en: {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    greeting: "Hello {{firstName}} {{lastName}}!",
    items_zero: "No items",
    items_one: "{{count}} item",
    items_other: "{{count}} items",
    invite: "They invited you",
    invite_female: "She invited you",
    invite_male: "He invited you",
    payment: "Paid {{amount, currency(EUR)}} on {{date, datetime(dateStyle: long)}}",
    onlyEn: "This text is only in English",
  },
  de: {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    greeting: "Hallo {{firstName}} {{lastName}}!",
    items_zero: "Keine Artikel",
    items_one: "{{count}} Artikel",
    items_other: "{{count}} Artikel",
    invite: "Sie haben dich eingeladen",
    invite_female: "Sie hat dich eingeladen",
    invite_male: "Er hat dich eingeladen",
    payment: "Bezahlt {{amount, currency(EUR)}} am {{date, datetime(dateStyle: long)}}",
  },
} as const;

export const typesafe = {
  en: {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    greeting: "Hello {firstName} {lastName}!",
    items: "{{count:No items|?? item|?? items}}",
    invite: "{gender|{female: She invited you, male: He invited you, *: They invited you}}",
    payment: "Paid {amount:number|currency} on {date:Date|longDate}",
    onlyEn: "This text is only in English",
  },
  de: {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    greeting: "Hallo {firstName} {lastName}!",
    items: "{{count:Keine Artikel|?? Artikel|?? Artikel}}",
    invite:
      "{gender|{female: Sie hat dich eingeladen, male: Er hat dich eingeladen, *: Sie haben dich eingeladen}}",
    payment: "Bezahlt {amount:number|currency} am {date:Date|longDate}",
  },
} as const;

type ParaglideVariant = {
  declarations: string[];
  selectors: string[];
  match: Record<string, string>;
};

const paraglidePlural = (zero: string, one: string, other: string): ParaglideVariant[] => [
  {
    declarations: ["input count", "local countPlural = count: plural"],
    selectors: ["count", "countPlural"],
    match: {
      "count=0, countPlural=*": zero,
      "count=*, countPlural=one": one,
      "count=*, countPlural=*": other,
    },
  },
];

const paraglideSelect = (female: string, male: string, other: string): ParaglideVariant[] => [
  {
    declarations: ["input gender"],
    selectors: ["gender"],
    match: { "gender=female": female, "gender=male": male, "gender=*": other },
  },
];

export const paraglide = {
  en: {
    simple: "Welcome",
    nested: { deep: { title: "Account settings" } },
    greeting: "Hello {firstName} {lastName}!",
    items: paraglidePlural("No items", "{count} item", "{count} items"),
    invite: paraglideSelect("She invited you", "He invited you", "They invited you"),
    payment: "Paid {amount: number style=currency currency=EUR} on {date: datetime dateStyle=long}",
    terms: "Please read the {#b}terms{/b} carefully.",
    onlyEn: "This text is only in English",
  },
  de: {
    simple: "Willkommen",
    nested: { deep: { title: "Kontoeinstellungen" } },
    greeting: "Hallo {firstName} {lastName}!",
    items: paraglidePlural("Keine Artikel", "{count} Artikel", "{count} Artikel"),
    invite: paraglideSelect(
      "Sie hat dich eingeladen",
      "Er hat dich eingeladen",
      "Sie haben dich eingeladen",
    ),
    payment:
      "Bezahlt {amount: number style=currency currency=EUR} am {date: datetime dateStyle=long}",
    terms: "Bitte lies die {#b}Bedingungen{/b} sorgfältig.",
  },
};

/** Flat ids for libraries whose catalogs are flat maps (@formatjs/intl, Lingui). */
export function flatten(catalog: object, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(catalog)) {
    const id = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof value === "string") out[id] = value;
    else if (value !== null && typeof value === "object") Object.assign(out, flatten(value, id));
  }
  return out;
}

/** Recursive merge (later wins), as the use-intl/next-intl docs suggest for fallback messages. */
export function deepMerge<T extends object>(base: T, override: object): T {
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(base));
  for (const [key, value] of Object.entries(override)) {
    const prev = out[key];
    out[key] =
      prev !== null && typeof prev === "object" && value !== null && typeof value === "object"
        ? deepMerge(prev, value)
        : value;
  }
  return out as T;
}

// ---------------------------------------------------------------------------------------------
// Scale catalogs: N keys per locale (bundle size: 200, type-checking: 2,000, memory: 5,000)
// ---------------------------------------------------------------------------------------------

export type ScaleMessage =
  | { kind: "text"; key: string; text: Record<Locale, string> }
  | { kind: "interp"; key: string; parts: Record<Locale, readonly [string, string, string]> }
  | {
      kind: "plural";
      key: string;
      forms: Record<Locale, { zero: string; one: string; other: string }>;
    };

/**
 * Deterministic synthetic catalog: 50 keys per section, 70% plain text, 20% two-param
 * interpolation, 10% plural. Keys are `s<section>_k<index>` so every library can use them as is.
 */
export function scaleMessages(count: number): ScaleMessage[] {
  const out: ScaleMessage[] = [];
  for (let n = 0; n < count; n++) {
    const section = Math.floor(n / 50);
    const key = `s${section}_k${n % 50}`;
    const slot = n % 10;
    if (slot === 0) {
      out.push({
        kind: "plural",
        key,
        forms: {
          en: {
            zero: `No files in folder ${n}`,
            one: `# file in folder ${n}`,
            other: `# files in folder ${n}`,
          },
          de: {
            zero: `Keine Dateien in Ordner ${n}`,
            one: `# Datei in Ordner ${n}`,
            other: `# Dateien in Ordner ${n}`,
          },
        },
      });
    } else if (slot <= 2) {
      out.push({
        kind: "interp",
        key,
        parts: {
          en: [`Hello `, ` `, `, you have notification ${n} in section ${section}`],
          de: [`Hallo `, ` `, `, du hast Benachrichtigung ${n} in Abschnitt ${section}`],
        },
      });
    } else {
      out.push({
        kind: "text",
        key,
        text: {
          en: `Label number ${n} for section ${section} of the application`,
          de: `Beschriftung Nummer ${n} für Abschnitt ${section} der Anwendung`,
        },
      });
    }
  }
  return out;
}

/** The params a scale message takes (`undefined` for plain text). */
export function scaleParams(message: ScaleMessage): Record<string, string | number> | undefined {
  if (message.kind === "interp") return INTERP_PARAMS;
  if (message.kind === "plural") return PLURAL_PARAMS;
  return undefined;
}

const INTERP_PARAMS = { firstName: "Ada", lastName: "Lovelace" };
const PLURAL_PARAMS = { count: 3 };

type Renderer = {
  text: (text: string) => unknown;
  interp: (parts: readonly [string, string, string]) => unknown;
  plural: (forms: { zero: string; one: string; other: string }) => unknown;
};

const RENDERERS = {
  icu: {
    text: (text) => text,
    interp: ([a, b, c]) => `${a}{firstName}${b}{lastName}${c}`,
    plural: ({ zero, one, other }) => `{count, plural, =0 {${zero}} one {${one}} other {${other}}}`,
  },
  simple: {
    text: (text) => text,
    interp: ([a, b, c]) => `${a}{firstName}${b}{lastName}${c}`,
    plural: ({ zero, one, other }) => ({
      zero,
      one: one.replace("#", "{count}"),
      other: other.replace("#", "{count}"),
    }),
  },
  typesafe: {
    text: (text) => text,
    interp: ([a, b, c]) => `${a}{firstName}${b}{lastName}${c}`,
    // `{{count:zero|one|other}}`, where `??` prints the count.
    plural: ({ zero, one, other }) =>
      `{{count:${zero}|${one.replace("#", "??")}|${other.replace("#", "??")}}}`,
  },
  paraglide: {
    text: (text) => text,
    interp: ([a, b, c]) => `${a}{firstName}${b}{lastName}${c}`,
    plural: ({ zero, one, other }) =>
      paraglidePlural(zero, one.replace("#", "{count}"), other.replace("#", "{count}")),
  },
} satisfies Record<string, Renderer>;

export type ScaleFamily = keyof typeof RENDERERS | "i18next" | "rosetta";

/**
 * A scale catalog for one locale in one family, as a plain value (object of strings, or of
 * sub-objects/arrays for families that need them). i18next and rosetta are handled separately
 * because their plurals change the key layout or need code.
 */
export function scaleCatalog(
  family: keyof typeof RENDERERS,
  messages: readonly ScaleMessage[],
  locale: Locale,
): Record<string, unknown> {
  const render: Renderer = RENDERERS[family];
  const out: Record<string, unknown> = {};
  for (const message of messages) {
    if (message.kind === "text") out[message.key] = render.text(message.text[locale]);
    else if (message.kind === "interp") out[message.key] = render.interp(message.parts[locale]);
    else out[message.key] = render.plural(message.forms[locale]);
  }
  return out;
}

/** i18next scale catalog: plurals become `_zero/_one/_other` keys. */
export function scaleCatalogI18next(
  messages: readonly ScaleMessage[],
  locale: Locale,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const message of messages) {
    if (message.kind === "text") out[message.key] = message.text[locale];
    else if (message.kind === "interp") {
      const [a, b, c] = message.parts[locale];
      out[message.key] = `${a}{{firstName}}${b}{{lastName}}${c}`;
    } else {
      const { zero, one, other } = message.forms[locale];
      out[`${message.key}_zero`] = zero;
      out[`${message.key}_one`] = one.replace("#", "{{count}}");
      out[`${message.key}_other`] = other.replace("#", "{{count}}");
    }
  }
  return out;
}

/** rosetta scale catalog as JavaScript source: plurals are function values. */
export function scaleCatalogRosettaSource(
  messages: readonly ScaleMessage[],
  locale: Locale,
): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.kind === "text") {
      lines.push(`  ${message.key}: ${JSON.stringify(message.text[locale])},`);
    } else if (message.kind === "interp") {
      const [a, b, c] = message.parts[locale];
      lines.push(`  ${message.key}: ${JSON.stringify(`${a}{{firstName}}${b}{{lastName}}${c}`)},`);
    } else {
      const { zero, one, other } = message.forms[locale];
      const pick = `(p) => p.count === 0 ? ${JSON.stringify(zero)} : (plural(p.count) === "one" ? ${JSON.stringify(one)} : ${JSON.stringify(other)}).replace("#", String(p.count))`;
      lines.push(`  ${message.key}: ${pick},`);
    }
  }
  return `const rules = new Intl.PluralRules(${JSON.stringify(locale)});\nconst plural = (n) => rules.select(n);\nexport default {\n${lines.join("\n")}\n};\n`;
}
