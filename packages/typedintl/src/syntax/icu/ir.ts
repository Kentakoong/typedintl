export interface ICUNamedStyles {
  readonly number?: Readonly<Record<string, Intl.NumberFormatOptions>> | undefined;
  readonly date?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
  readonly time?: Readonly<Record<string, Intl.DateTimeFormatOptions>> | undefined;
}

export interface IRMeta {
  readonly hasMarkup: boolean;
}

export interface IRMatch {
  readonly type: "match";
  readonly kind: "plural" | "selectordinal" | "select";
  readonly name: string;
  readonly offset?: number | undefined;
  readonly cases: Readonly<Record<string, readonly IRPart[]>>;
}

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

export interface IRMessage {
  readonly parts: readonly IRPart[];
  readonly meta: IRMeta;
}
