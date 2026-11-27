import { createBoundedCache, isFn, isObj, own, primitiveStr } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "../../core/types.js";
import { getDateTimeFormat, getNumberFormat } from "../../intl/cache.js";
import type { ICUNamedStyles, IRMessage, IRPart } from "./ir.js";
import { parseICU } from "./parser.js";

export interface ICUSyntaxOptions {
  readonly styles?: ICUNamedStyles | undefined;
  readonly cacheSize?: number | undefined;
}

const NUMBER_PRESETS: Readonly<Record<string, Intl.NumberFormatOptions>> = {
  integer: { maximumFractionDigits: 0 },
  percent: { style: "percent" },
  decimal: { style: "decimal" },
  scientific: { notation: "scientific" },
  compact: { notation: "compact" },
};

const DATE_STYLE_MAP: Readonly<Record<string, "short" | "medium" | "long" | "full">> = {
  short: "short",
  medium: "medium",
  long: "long",
  full: "full",
};

function isPartList(val: unknown): val is readonly IRPart[] {
  return Array.isArray(val);
}

function asNumberFormatOptions(val: unknown): Intl.NumberFormatOptions | undefined {
  return isObj(val) ? val : undefined;
}

function asDateTimeFormatOptions(val: unknown): Intl.DateTimeFormatOptions | undefined {
  return isObj(val) ? val : undefined;
}

function resolveNamedDateTime(
  kind: "date" | "time",
  style: string | undefined,
  custom?: Readonly<Record<string, Intl.DateTimeFormatOptions>>,
): Intl.DateTimeFormatOptions {
  if (style === undefined || style.length === 0) {
    return kind === "date" ? { dateStyle: "medium" } : { timeStyle: "medium" };
  }
  const named = asDateTimeFormatOptions(own(custom, style));
  if (named) return named;
  const preset = DATE_STYLE_MAP[style];
  if (preset !== undefined) {
    return kind === "date" ? { dateStyle: preset } : { timeStyle: preset };
  }
  return kind === "date" ? { dateStyle: "medium" } : { timeStyle: "medium" };
}

const coalesce = (out: unknown[]): string | unknown[] => {
  const merged: unknown[] = [];
  for (const item of out) {
    const prev = merged.at(-1);
    if (typeof item === "string" && typeof prev === "string") {
      merged[merged.length - 1] = prev + item;
    } else if (item !== "") {
      merged.push(item);
    }
  }
  return merged.some((v) => typeof v !== "string") ? merged : merged.join("");
};

const coalesceParts = (parts: MessagePart[]): MessagePart[] => {
  const out: MessagePart[] = [];
  for (const p of parts) {
    const prev = out.at(-1);
    if (p.type === "text" && prev?.type === "text") {
      out[out.length - 1] = { type: "text", value: prev.value + p.value };
    } else if (p.type !== "text" || p.value !== "") {
      out.push(p);
    }
  }
  return out;
};

const MARKUP_OR_ARG_RE = /[<{'\\]/u;

function getCaseBranch(
  cases: Readonly<Record<string, readonly IRPart[]>>,
  key: string,
): readonly IRPart[] {
  const raw = own(cases, key) ?? own(cases, "other");
  return isPartList(raw) ? raw : [];
}

/** Create an ICU MessageFormat 1.0 SyntaxAdapter backed by `@formatjs/icu-messageformat-parser` and bounded LRU caches. */
export function createICUSyntax(options?: ICUSyntaxOptions): SyntaxAdapter<"icu"> {
  const cacheSize = options?.cacheSize ?? 256;
  const irCache = createBoundedCache<IRMessage>(cacheSize);
  const intlCache = createBoundedCache<object>(cacheSize);
  const styles = options?.styles;

  const getIR = (template: string): IRMessage => irCache.get(template, () => parseICU(template).ir);

  const getPR = (locale: string, type: Intl.PluralRuleType): Intl.PluralRules => {
    const k = `pr\0${locale}\0${type}`;
    const hit = intlCache.get(k);
    if (hit instanceof Intl.PluralRules) return hit;
    const pr = new Intl.PluralRules(locale, { type });
    intlCache.set(k, pr);
    return pr;
  };

  const pickBranch = (
    part: Extract<IRPart, { type: "match" }>,
    raw: unknown,
    locale: string,
  ): { readonly branch: readonly IRPart[]; readonly nextPound?: number | undefined } => {
    const { cases, kind } = part;
    if (kind === "select") {
      const k = primitiveStr(raw) ?? "";
      return { branch: getCaseBranch(cases, k) };
    }
    const n = raw == null ? Number.NaN : Number(raw);
    if (Number.isNaN(n)) return { branch: getCaseBranch(cases, "other") };
    const adjusted = n - (part.offset ?? 0);
    const exact = `=${n === 0 ? 0 : n}`;
    const exactRaw = own(cases, exact);
    if (isPartList(exactRaw)) {
      return { branch: exactRaw, nextPound: adjusted };
    }
    const cat = getPR(locale, kind === "selectordinal" ? "ordinal" : "cardinal").select(adjusted);
    return {
      branch: getCaseBranch(cases, cat),
      nextPound: adjusted,
    };
  };

  const evalLeaf = (
    part: IRPart,
    params: Record<string, unknown> | undefined,
    locale: string,
    pound: number | undefined,
  ): string => {
    if (part.type === "text") return part.value;
    if (part.type === "pound") {
      return pound === undefined
        ? "#"
        : getNumberFormat(locale, undefined, intlCache).format(pound);
    }
    if (part.type === "var") {
      const v = own(params, part.name);
      if (v == null) return `{${part.name}}`;
      if (typeof v === "number") return getNumberFormat(locale, undefined, intlCache).format(v);
      return primitiveStr(v) ?? `{${part.name}}`;
    }
    if (part.type === "format") {
      const v = own(params, part.name);
      if (v == null) return `{${part.name}}`;
      if (part.kind === "number") {
        let num = Number(v);
        if (part.parsedOptions) {
          const scale = part.skeletonScale ?? 1;
          if (part.skeletonPercent === true) {
            num = scale === 100 ? num : (num * scale) / 100;
          } else if (scale !== 1) {
            num = num * scale;
          }
          return getNumberFormat(locale, part.parsedOptions, intlCache).format(num);
        }
        const nfOpts =
          asNumberFormatOptions(own(styles?.number, part.style ?? "")) ??
          NUMBER_PRESETS[part.style ?? ""] ??
          {};
        return getNumberFormat(locale, nfOpts, intlCache).format(num);
      }
      const d =
        v instanceof Date
          ? v
          : typeof v === "number" || typeof v === "string"
            ? new Date(v)
            : undefined;
      if (d === undefined) return `{${part.name}}`;
      const opts =
        part.parsedOptions ?? resolveNamedDateTime(part.kind, part.style, styles?.[part.kind]);
      return getDateTimeFormat(locale, opts, intlCache).format(d);
    }
    return "";
  };

  const evalParts = (
    parts: readonly IRPart[],
    params: Record<string, unknown> | undefined,
    locale: string,
    pound?: number,
  ): unknown[] => {
    const out: unknown[] = [];
    for (const part of parts) {
      if (part.type === "match") {
        const { branch, nextPound } = pickBranch(part, own(params, part.name), locale);
        out.push(...evalParts(branch, params, locale, part.kind === "select" ? pound : nextPound));
      } else if (part.type === "tag") {
        const inner =
          part.children.length > 0 ? coalesce(evalParts(part.children, params, locale, pound)) : "";
        const fn = own(params, part.name);
        if (isFn(fn)) {
          out.push(fn(inner));
        } else if (Array.isArray(inner)) {
          out.push(...inner);
        } else if (inner !== "") {
          out.push(inner);
        }
      } else {
        out.push(evalLeaf(part, params, locale, pound));
      }
    }
    return out;
  };

  const evalToMessageParts = (
    parts: readonly IRPart[],
    params: Record<string, unknown> | undefined,
    locale: string,
    pound?: number,
  ): MessagePart[] => {
    const out: MessagePart[] = [];
    for (const part of parts) {
      if (part.type === "match") {
        const { branch, nextPound } = pickBranch(part, own(params, part.name), locale);
        out.push(
          ...evalToMessageParts(branch, params, locale, part.kind === "select" ? pound : nextPound),
        );
      } else if (part.type === "tag") {
        out.push({
          type: "tag",
          name: part.name,
          children: evalToMessageParts(part.children, params, locale, pound),
        });
      } else {
        out.push({ type: "text", value: evalLeaf(part, params, locale, pound) });
      }
    }
    return coalesceParts(out);
  };

  return {
    id: "icu",
    format(template, params, locale) {
      if (!MARKUP_OR_ARG_RE.test(template)) return template;
      const ir = getIR(template);
      const result = coalesce(evalParts(ir.parts, params, locale));
      return ir.meta.hasMarkup ? result : typeof result === "string" ? result : "";
    },
    formatToParts(template, params, locale) {
      if (!MARKUP_OR_ARG_RE.test(template)) {
        return template.length > 0 ? [{ type: "text", value: template }] : [];
      }
      return evalToMessageParts(getIR(template).parts, params, locale);
    },
  };
}

/** Default ICU MessageFormat 1.0 syntax adapter. */
export const icuSyntax: SyntaxAdapter<"icu"> = createICUSyntax();
