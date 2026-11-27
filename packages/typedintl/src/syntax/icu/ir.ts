/** Custom named styles referenced as `{n, number, name}` / `{d, date, name}` / `{t, time, name}`. */
export interface ICUNamedStyles {
  /** Styles for `{n, number, name}`. */
  readonly number?: Readonly<Record<string, Intl.NumberFormatOptions>> | undefined;
  /** Styles for `{d, date, name}`. */
  readonly date?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
  /** Styles for `{t, time, name}`. */
  readonly time?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
}

/** Facts about a compiled message. */
export interface IRMeta {
  /** `true` when the message contains tags, so the result may be a part list. */
  readonly hasMarkup: boolean;
}

/** Compiled `plural` / `selectordinal` / `select` argument. */
export interface IRMatch {
  readonly type: "match";
  readonly kind: "plural" | "selectordinal" | "select";
  readonly name: string;
  readonly offset?: number | undefined;
  readonly cases: Readonly<Record<string, readonly IRPart[]>>;
}

/** One node of a compiled ICU message. */
export type IRPart =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "var"; readonly name: string }
  | { readonly type: "pound" }
  | {
      readonly type: "format";
      readonly name: string;
      readonly kind: "number";
      readonly style?: string | undefined;
      readonly parsedOptions?: Intl.NumberFormatOptions | undefined;
      readonly skeletonPercent?: boolean | undefined;
      readonly skeletonScale?: number | undefined;
    }
  | {
      readonly type: "format";
      readonly name: string;
      readonly kind: "date" | "time";
      readonly style?: string | undefined;
      readonly parsedOptions?: Intl.DateTimeFormatOptions | undefined;
    }
  | IRMatch
  | {
      readonly type: "tag";
      readonly name: string;
      readonly selfClosing?: boolean | undefined;
      readonly children: readonly IRPart[];
    };

/** Compiled ICU message produced by `parseICU`. */
export interface IRMessage {
  readonly parts: readonly IRPart[];
  readonly meta: IRMeta;
}
