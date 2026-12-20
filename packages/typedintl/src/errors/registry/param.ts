import type { ParamDef, ParamType } from "./types.js";

// oxlint-disable-next-line typescript/no-generated-empty-object-type -- Neutral extra fields of a plain param.
type NoExtra = Record<never, never>;

/** An optional param definition. */
export type OptionalParam<TType extends ParamType, TExtra extends object = NoExtra> = {
  readonly type: TType;
  readonly optional: true;
} & TExtra;

/** A required param definition with an `optional()` modifier. */
export type Param<TType extends ParamType, TExtra extends object = NoExtra> = {
  readonly type: TType;
} & TExtra & {
    /** Marks the param optional. Optional params can never appear in messages. */
    readonly optional: () => OptionalParam<TType, TExtra>;
  };

function param<TType extends ParamType, TExtra extends object>(
  type: TType,
  extra: TExtra,
): Param<TType, TExtra> {
  return { type, ...extra, optional: () => ({ type, optional: true as const, ...extra }) };
}

const NONE = {};

/** Param builders for `defineErrors`. Every param is required unless `.optional()` is called. */
// oxlint-disable-next-line eslint/id-length -- `p.string()` reads like a schema; the short name is the API.
export const p: {
  /** Safe integer. Wire: JSON number. */
  readonly integer: () => Param<"integer">;
  /** Finite number. Wire: JSON number. */
  readonly number: () => Param<"number">;
  /** String. Wire: JSON string. */
  readonly string: () => Param<"string">;
  /** Boolean. Wire: `true`/`false`; messages see `"true"`/`"false"`. */
  readonly boolean: () => Param<"boolean">;
  /** RFC 3339 UTC timestamp. Wire: `"2026-09-30T16:59:59Z"`. */
  readonly datetime: () => Param<"datetime">;
  /** Calendar date. Wire: `"YYYY-MM-DD"`. */
  readonly date: () => Param<"date">;
  /** Non-negative integer number of seconds. */
  readonly durationSeconds: () => Param<"duration_seconds">;
  /** Wire: `{ "amountMinor": int, "currency": "THB" }`. */
  readonly money: () => Param<"money">;
  /** Non-negative integer byte count. */
  readonly bytes: () => Param<"bytes">;
  /** ISO 4217 code. Messages see the localized currency name. */
  readonly currency: () => Param<"currency">;
  /**
   * One value of the registry enum `name`. A message prints its label (`errors.enums.<name>.<value>`)
   * or selects on the value (`{x, select, a {…} other {…}}`, where a value the client does not know
   * reaches `other`), not both.
   */
  readonly enum: <const TName extends string>(
    name: TName,
  ) => Param<"enum", { readonly enum: TName }>;
  /** Array of `of` items. Messages see a localized list, and its length as `{<name>Count}`. */
  readonly list: <const TOf extends ParamDef>(of: TOf) => Param<"list", { readonly of: TOf }>;
  /** Object with typed fields; only allowed as `list` items. */
  readonly object: <const TFields extends Readonly<Record<string, ParamDef>>>(
    fields: TFields,
  ) => Param<"object", { readonly fields: TFields }>;
} = {
  integer: () => param("integer", NONE),
  number: () => param("number", NONE),
  string: () => param("string", NONE),
  boolean: () => param("boolean", NONE),
  datetime: () => param("datetime", NONE),
  date: () => param("date", NONE),
  durationSeconds: () => param("duration_seconds", NONE),
  money: () => param("money", NONE),
  bytes: () => param("bytes", NONE),
  currency: () => param("currency", NONE),
  enum: (name) => param("enum", { enum: name }),
  list: (of) => param("list", { of }),
  object: (fields) => param("object", { fields }),
};
