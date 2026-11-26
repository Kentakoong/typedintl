import { createBoundedCache } from "@typedintl/shared";
import type { MessagePart, SyntaxAdapter } from "../../core/types.js";
import { getDateTimeFormat, getNumberFormat } from "../../intl/cache.js";
import type { IRMessage, IRPart } from "./ir.js";
import { parseICU } from "./parser.js";
import { type ICUNamedStyles, resolveDateTimeStyle, resolveNumberStyle } from "./skeletons.js";

export interface ICUSyntaxOptions {
  readonly styles?: ICUNamedStyles | undefined;
  readonly cacheSize?: number | undefined;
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

/** Create an ICU MessageFormat 1.0 SyntaxAdapter backed by bounded Intl caches. */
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
      return { branch: (Object.hasOwn(cases, k) ? cases[k] : cases["other"]) ?? [] };
    }
    const n = raw != null ? Number(raw) : Number.NaN;
    if (Number.isNaN(n)) return { branch: cases["other"] ?? [] };
    const adjusted = n - (part.offset ?? 0);
    const exact = `=${n === 0 ? 0 : n}`;
    if (Object.hasOwn(cases, exact)) {
      return { branch: cases[exact]!, nextPound: adjusted };
    }
    const cat = getPR(locale, kind === "selectordinal" ? "ordinal" : "cardinal").select(adjusted);
    return {
      branch: (Object.hasOwn(cases, cat) ? cases[cat] : cases["other"]) ?? [],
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
      const v = params?.[part.name];
      if (v == null) return `{${part.name}}`;
      return typeof v === "number"
        ? getNumberFormat(locale, undefined, intlCache).format(v)
        : String(v);
    }
    if (part.type === "format") {
      const v = params?.[part.name];
      if (v == null) return `{${part.name}}`;
      if (part.kind === "number") {
        const spec = resolveNumberStyle(part.style, styles?.number);
        let num = Number(v);
        if (spec.skeletonPercent) {
          num = spec.scale === 100 ? num : (num * spec.scale) / 100;
        } else if (spec.scale !== 1) {
          num = num * spec.scale;
        }
        return getNumberFormat(locale, spec.options, intlCache).format(num);
      }
      const d = v instanceof Date ? v : new Date(v as number | string);
      const opts = resolveDateTimeStyle(part.kind, part.style, styles?.[part.kind]);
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
        const { branch, nextPound } = pickBranch(part, params?.[part.name], locale);
        out.push(...evalParts(branch, params, locale, part.kind === "select" ? pound : nextPound));
      } else if (part.type === "tag") {
        const inner = part.children.length
          ? coalesce(evalParts(part.children, params, locale, pound))
          : "";
        const fn = params?.[part.name];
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
        const { branch, nextPound } = pickBranch(part, params?.[part.name], locale);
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
