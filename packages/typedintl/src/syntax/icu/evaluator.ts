import { createBoundedCache, own } from "@typedintl/shared";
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

const DATE_STYLES = new Set(["short", "medium", "long", "full"]);

function resolveNamedDateTime(
  kind: "date" | "time",
  style: string | undefined,
  custom?: Readonly<Record<string, Intl.DateTimeFormatOptions>>,
): Intl.DateTimeFormatOptions {
  if (!style) return kind === "date" ? { dateStyle: "medium" } : { timeStyle: "medium" };
  const named = own<Intl.DateTimeFormatOptions>(custom, style);
  if (named) return named;
  if (DATE_STYLES.has(style)) {
    const ds = style as "short" | "medium" | "long" | "full";
    return kind === "date" ? { dateStyle: ds } : { timeStyle: ds };
  }
  return kind === "date" ? { dateStyle: "medium" } : { timeStyle: "medium" };
}

const coalesce = (out: unknown[]): string | unknown[] => {
  const merged: unknown[] = [];
  for (const item of out) {
    if (typeof item === "string" && typeof merged[merged.length - 1] === "string") {
      merged[merged.length - 1] = (merged[merged.length - 1] as string) + item;
    } else if (item !== "") {
      merged.push(item);
    }
  }
  return merged.some((v) => typeof v !== "string") ? merged : merged.join("");
};

const coalesceParts = (parts: MessagePart[]): MessagePart[] => {
  const out: MessagePart[] = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (p.type === "text" && prev?.type === "text") {
      out[out.length - 1] = { type: "text", value: prev.value + p.value };
    } else if (p.type !== "text" || p.value !== "") {
      out.push(p);
    }
  }
  return out;
};

/** Create an ICU MessageFormat 1.0 SyntaxAdapter backed by `@formatjs/icu-messageformat-parser` and bounded LRU caches. */
export function createICUSyntax(options?: ICUSyntaxOptions): SyntaxAdapter<"icu"> {
  const cacheSize = options?.cacheSize ?? 256;
  const irCache = createBoundedCache<IRMessage>(cacheSize);
  const intlCache = createBoundedCache<object>(cacheSize);
  const styles = options?.styles;

  const getIR = (template: string): IRMessage => irCache.get(template, () => parseICU(template).ir);

  const getPR = (locale: string, type: Intl.PluralRuleType): Intl.PluralRules =>
    intlCache.get(
      `pr\0${locale}\0${type}`,
      () => new Intl.PluralRules(locale, { type }),
    ) as Intl.PluralRules;

  const pickBranch = (
    part: Extract<IRPart, { type: "match" }>,
    raw: unknown,
    locale: string,
  ): { readonly branch: readonly IRPart[]; readonly nextPound?: number | undefined } => {
    const { cases, kind } = part;
    if (kind === "select") {
      const k = raw != null ? String(raw) : "";
      return {
        branch: own<readonly IRPart[]>(cases, k) ?? own<readonly IRPart[]>(cases, "other") ?? [],
      };
    }
    const n = raw != null ? Number(raw) : Number.NaN;
    if (Number.isNaN(n)) return { branch: own<readonly IRPart[]>(cases, "other") ?? [] };
    const adjusted = n - (part.offset ?? 0);
    const exact = `=${n === 0 ? 0 : n}`;
    const exactBranch = own<readonly IRPart[]>(cases, exact);
    if (exactBranch !== undefined) {
      return { branch: exactBranch, nextPound: adjusted };
    }
    const cat = getPR(locale, kind === "selectordinal" ? "ordinal" : "cardinal").select(adjusted);
    return {
      branch: own<readonly IRPart[]>(cases, cat) ?? own<readonly IRPart[]>(cases, "other") ?? [],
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
      return typeof v === "number"
        ? getNumberFormat(locale, undefined, intlCache).format(v)
        : String(v);
    }
    if (part.type === "format") {
      const v = own(params, part.name);
      if (v == null) return `{${part.name}}`;
      if (part.kind === "number") {
        let num = Number(v);
        if (part.parsedOptions) {
          const scale = part.skeletonScale ?? 1;
          if (part.skeletonPercent) {
            num = scale === 100 ? num : (num * scale) / 100;
          } else if (scale !== 1) {
            num = num * scale;
          }
          return getNumberFormat(
            locale,
            part.parsedOptions as Intl.NumberFormatOptions,
            intlCache,
          ).format(num);
        }
        const nfOpts =
          own<Intl.NumberFormatOptions>(styles?.number, part.style ?? "") ??
          own<Intl.NumberFormatOptions>(NUMBER_PRESETS, part.style ?? "") ??
          {};
        return getNumberFormat(locale, nfOpts, intlCache).format(num);
      }
      const d = v instanceof Date ? v : new Date(v as number | string);
      const opts = part.parsedOptions
        ? (part.parsedOptions as Intl.DateTimeFormatOptions)
        : resolveNamedDateTime(part.kind, part.style, styles?.[part.kind]);
      return getDateTimeFormat(locale, opts, intlCache).format(d);
    }
    return "";
  };

  const evalParts = (
    parts: readonly IRPart[],
    params: Record<string, unknown> | undefined,
    locale: string,
    pound: number | undefined,
  ): unknown[] => {
    const out: unknown[] = [];
    for (const part of parts) {
      if (part.type === "match") {
        const { branch, nextPound } = pickBranch(part, own(params, part.name), locale);
        out.push(...evalParts(branch, params, locale, part.kind === "select" ? pound : nextPound));
      } else if (part.type === "tag") {
        const inner = part.children.length
          ? coalesce(evalParts(part.children, params, locale, pound))
          : "";
        const fn = own(params, part.name);
        if (typeof fn === "function") {
          out.push((fn as (c: unknown) => unknown)(inner));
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
    pound: number | undefined,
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
      if (!/[<{']/.test(template)) return template;
      const ir = getIR(template);
      const result = coalesce(evalParts(ir.parts, params, locale, undefined));
      return ir.meta.hasMarkup ? result : typeof result === "string" ? result : String(result);
    },
    formatToParts(template, params, locale) {
      if (!/[<{']/.test(template)) {
        return template ? [{ type: "text", value: template }] : [];
      }
      return evalToMessageParts(getIR(template).parts, params, locale, undefined);
    },
  };
}

/** Default ICU MessageFormat 1.0 syntax adapter. */
export const icuSyntax: SyntaxAdapter<"icu"> = createICUSyntax();
