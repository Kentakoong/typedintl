declare const LOCALIZED_BRAND: unique symbol;
declare const VARIABLE_LIST_BRAND: unique symbol;
declare const SELECTOR_PATH: unique symbol;
declare const SELECTOR_VAL: unique symbol;

export type LocalizedString = string & { readonly [LOCALIZED_BRAND]: true };

export type VariableList = readonly string[] & { readonly [VARIABLE_LIST_BRAND]: true };

export type MessagePart =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "tag"; readonly name: string; readonly children: readonly MessagePart[] };

export type CatalogValue =
  | string
  | readonly CatalogValue[]
  | { readonly [key: string]: CatalogValue };
export type CatalogObject = { readonly [key: string]: CatalogValue };

type Trim<S extends string> = S extends ` ${infer R}`
  ? Trim<R>
  : S extends `${infer L} `
    ? Trim<L>
    : S;

type IsValidTagName<T extends string> = T extends ""
  ? false
  : T extends
        | `${string} ${string}`
        | `${string}<${string}`
        | `${string}>${string}`
        | `${string}/${string}`
    ? false
    : true;

type ExtractPlaceholders<S extends string> = string extends S
  ? never
  : S extends `${string}{${infer K}}${infer Rest}`
    ? (K extends "" | `${string}{${string}` ? never : Trim<K>) | ExtractPlaceholders<Rest>
    : never;

type ExtractTags<S extends string> = string extends S
  ? never
  : S extends `${string}<${infer Tag}/>${infer Rest}`
    ? (IsValidTagName<Tag> extends true ? Tag : never) | ExtractTags<Rest>
    : S extends `${string}<${infer Tag}>${infer Inner}</${infer Close}>${infer Rest}`
      ? Tag extends Close
        ? (IsValidTagName<Tag> extends true ? Tag : never) | ExtractTags<Inner> | ExtractTags<Rest>
        : ExtractTags<`${Inner}</${Close}>${Rest}`>
      : never;

type BuildSimpleParams<Placeholders extends string, Tags extends string> = ([Placeholders] extends [
  never,
]
  ? unknown
  : { readonly [K in Placeholders]: string | number }) &
  ([Tags] extends [never] ? unknown : { readonly [T in Tags]: (children: string) => unknown });

type Prettify<T> = { [K in keyof T]: T[K] };

export type ParseSimpleParams<S extends string> = string extends S
  ? { readonly [key: string]: unknown }
  : [ExtractPlaceholders<S> | ExtractTags<S>] extends [never]
    ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Empty parameter map requires keyof = never for HasRequiredParams.
      Record<never, never>
    : Prettify<BuildSimpleParams<ExtractPlaceholders<S>, ExtractTags<S>>>;

export interface SyntaxParamMap<S extends string> {
  simple: ParseSimpleParams<S>;
}

export type SyntaxId = Extract<keyof SyntaxParamMap<string>, string>;

export type InferSyntaxParams<
  TId extends string,
  S extends string,
> = TId extends keyof SyntaxParamMap<S>
  ? SyntaxParamMap<S>[TId]
  : { readonly [key: string]: unknown };

export interface SyntaxAdapter<TId extends string = string> {
  readonly id: TId;
  resolveKey?(
    key: string,
    locale: string,
    params: Record<string, unknown> | undefined,
    has: (key: string) => boolean,
  ): string | undefined;
  format(
    template: string,
    params: Record<string, unknown> | undefined,
    locale: string,
  ): string | readonly unknown[];
  formatToParts?(
    template: string,
    params: Record<string, unknown> | undefined,
    locale: string,
  ): MessagePart[];
}

export type LocaleShape<T> = T extends VariableList
  ? readonly string[]
  : T extends string
    ? string
    : T extends readonly unknown[]
      ? number extends T["length"]
        ? readonly LocaleShape<T[number]>[]
        : { readonly [K in keyof T]: LocaleShape<T[K]> }
      : T extends object
        ? { readonly [K in keyof T]: LocaleShape<T[K]> }
        : never;

export interface SelectorLeaf<TPath extends string = string, TVal = string> {
  readonly [SELECTOR_PATH]: TPath;
  readonly [SELECTOR_VAL]: TVal;
}

export interface SelectorBranch<TPath extends string = string, TVal = CatalogObject> {
  readonly [SELECTOR_PATH]: TPath;
  readonly [SELECTOR_VAL]: TVal;
}

type JoinKey<Prefix extends string, K extends string | number> = Prefix extends ""
  ? `${K}`
  : `${Prefix}.${K}`;

export type SelectorNode<
  T,
  Path extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? SelectorLeaf<Path>
  : T extends string
    ? SelectorLeaf<Path, T>
    : T extends readonly unknown[]
      ? SelectorLeaf<Path, T>
      : SelectorBranch<Path, T> & {
          readonly [K in keyof T]: K extends string | number
            ? SelectorNode<T[K], JoinKey<Path, K>, [...Depth, 1]>
            : never;
        };

type LookupSegment<T, K extends string> = K extends keyof T
  ? T[K]
  : K extends `${infer N extends number}`
    ? N extends keyof T
      ? T[N]
      : never
    : never;

export type LookupPath<T, P extends string> = P extends ""
  ? T
  : P extends keyof T
    ? T[P]
    : P extends `${infer Head}.${infer Tail}`
      ? LookupPath<LookupSegment<T, Head>, Tail>
      : LookupSegment<T, P>;

export type LeafPaths<
  T,
  Prefix extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? never
  : T extends string
    ? Prefix
    : T extends readonly unknown[]
      ? never
      : T extends object
        ? {
            [K in keyof T & (string | number)]: LeafPaths<T[K], JoinKey<Prefix, K>, [...Depth, 1]>;
          }[keyof T & (string | number)]
        : never;

export type ListPaths<
  T,
  Prefix extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? never
  : T extends readonly string[]
    ? Prefix
    : T extends string | readonly unknown[]
      ? never
      : T extends object
        ? {
            [K in keyof T & (string | number)]: ListPaths<T[K], JoinKey<Prefix, K>, [...Depth, 1]>;
          }[keyof T & (string | number)]
        : never;

type IsObjectArray<T> = T extends readonly (infer Elem)[]
  ? Elem extends string
    ? false
    : Elem extends Record<string | number, string>
      ? true
      : false
  : false;

export type ArrayMapPaths<
  T,
  Prefix extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? never
  : IsObjectArray<T> extends true
    ? Prefix
    : T extends string | readonly unknown[]
      ? never
      : T extends object
        ? {
            [K in keyof T & (string | number)]: ArrayMapPaths<
              T[K],
              JoinKey<Prefix, K>,
              [...Depth, 1]
            >;
          }[keyof T & (string | number)]
        : never;

type IsFlatStringMap<T> = T extends readonly unknown[]
  ? false
  : T extends object
    ? [keyof T] extends [never]
      ? false
      : { [K in keyof T]: T[K] extends string ? true : false }[keyof T] extends true
        ? true
        : false
    : false;

export type MapPaths<
  T,
  Prefix extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? never
  : T extends string | readonly string[]
    ? never
    : T extends object
      ? | (IsFlatStringMap<T> extends true ? (Prefix extends "" ? never : Prefix) : never)
        | {
            [K in keyof T & (string | number)]: MapPaths<T[K], JoinKey<Prefix, K>, [...Depth, 1]>;
          }[keyof T & (string | number)]
      : never;

export type ScopePaths<
  T,
  Prefix extends string = "",
  Depth extends 1[] = [],
> = Depth["length"] extends 8
  ? never
  : T extends string | readonly string[]
    ? never
    : T extends object
      ? | (Prefix extends "" ? never : Prefix)
        | {
            [K in keyof T & (string | number)]: ScopePaths<T[K], JoinKey<Prefix, K>, [...Depth, 1]>;
          }[keyof T & (string | number)]
      : never;

export interface MessageDescriptor<
  TKey extends string = string,
  TParams = Record<string, unknown> | undefined,
> {
  readonly $typedintl: 1;
  readonly key: TKey;
  readonly params?: TParams;
}

export type CatalogLoader<TLocale extends string = string> = (
  locale: TLocale,
  namespace?: string,
) => Record<string, unknown> | Promise<Record<string, unknown>>;

export interface MissingTranslationEvent {
  readonly locale: string;
  readonly key: string;
  readonly fallbackLocale?: string | undefined;
}

export interface CreateIntlOptions<
  TLocales extends Record<string, object | undefined>,
  TDefaultLocale extends keyof TLocales & string = keyof TLocales & string,
  TSyntax extends SyntaxAdapter = SyntaxAdapter<"simple">,
> {
  readonly defaultLocale: TDefaultLocale;
  readonly fallbackLocale?: (keyof TLocales & string) | undefined;
  readonly locales: TLocales;
  readonly syntax?: TSyntax | undefined;
  readonly load?: CatalogLoader<keyof TLocales & string> | undefined;
  readonly onMissing?: ((event: MissingTranslationEvent) => void) | undefined;
}

type HasRequiredKeys<T> = [T] extends [never]
  ? false
  : undefined extends T
    ? false
    : string extends keyof T
      ? false
      : [keyof T] extends [never]
        ? false
        : true;

export type ParamsArgs<TParams> = [TParams] extends [never]
  ? []
  : [keyof TParams] extends [never]
    ? []
    : HasRequiredKeys<TParams> extends true
      ? [params: TParams]
      : [params?: TParams];

type TupleToLocalized<T extends readonly string[]> = number extends T["length"]
  ? readonly LocalizedString[]
  : { readonly [K in keyof T]: LocalizedString };

type ResolveResult<TParams> =
  TParams extends Record<string, unknown>
    ? {
        [K in keyof TParams]: TParams[K] extends (...args: never[]) => infer R
          ? string extends R
            ? never
            : R
          : never;
      }[keyof TParams] extends infer TNonString
      ? [TNonString] extends [never]
        ? LocalizedString
        : readonly (string | TNonString)[]
      : LocalizedString
    : LocalizedString;

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never;

type MapEntryParams<
  TMap extends Record<string | number, string>,
  TSyntaxId extends string,
> = UnionToIntersection<
  {
    [K in keyof TMap]: InferSyntaxParams<TSyntaxId, TMap[K]>;
  }[keyof TMap]
>;

type ListEntryParams<
  TList extends readonly string[],
  TSyntaxId extends string,
> = UnionToIntersection<
  {
    [K in keyof TList & number]: InferSyntaxParams<TSyntaxId, TList[K]>;
  }[keyof TList & number]
>;

type SafeStringAt<T, K> = K extends keyof T ? (T[K] extends string ? T[K] : string) : string;

type ArrayItemKeys<TArr extends readonly object[]> = keyof TArr[number] & (string | number);

type ArrayFieldParams<
  TArr extends readonly object[],
  K extends ArrayItemKeys<TArr>,
  TSyntaxId extends string,
> = UnionToIntersection<
  TArr[number] extends infer Elem
    ? K extends keyof Elem
      ? InferSyntaxParams<TSyntaxId, Elem[K] & string>
      : never
    : never
>;

export type MappedObjectItem<TArr extends readonly object[], TSyntaxId extends string> = {
  readonly [K in ArrayItemKeys<TArr>]: <
    TArgs extends ParamsArgs<ArrayFieldParams<TArr, K, TSyntaxId>>,
  >(
    ...args: TArgs
  ) => ResolveResult<TArgs[0]>;
};

export type DescriptorParamContract<TParams> = [TParams] extends [never]
  ? undefined
  : [keyof TParams] extends [never]
    ? undefined
    : TParams;

export interface TranslationFn<TCatalog, TSyntaxId extends string = "simple"> {
  <
    TPath extends LeafPaths<TCatalog>,
    TArgs extends ParamsArgs<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TPath> & string>>,
  >(
    key: TPath,
    ...args: TArgs
  ): ResolveResult<TArgs[0]>;

  <TPath extends string, TVal extends string>(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TVal>,
    ...args: ParamsArgs<InferSyntaxParams<TSyntaxId, TVal>>
  ): LocalizedString;

  <TKey extends LeafPaths<TCatalog>>(
    descriptor: MessageDescriptor<
      TKey,
      DescriptorParamContract<InferSyntaxParams<TSyntaxId, LookupPath<TCatalog, TKey> & string>>
    >,
  ): LocalizedString;

  list<TPath extends ListPaths<TCatalog>>(
    key: TPath,
    ...args: ParamsArgs<ListEntryParams<LookupPath<TCatalog, TPath> & readonly string[], TSyntaxId>>
  ): TupleToLocalized<LookupPath<TCatalog, TPath> & readonly string[]>;

  list<TPath extends string, TVal extends readonly string[]>(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TVal>,
    ...args: ParamsArgs<ListEntryParams<TVal, TSyntaxId>>
  ): TupleToLocalized<TVal>;

  map<TPath extends MapPaths<TCatalog>>(
    key: TPath,
    ...args: ParamsArgs<
      MapEntryParams<LookupPath<TCatalog, TPath> & Record<string | number, string>, TSyntaxId>
    >
  ): {
    readonly [K in keyof LookupPath<TCatalog, TPath>]: LocalizedString;
  };

  map<TPath extends string, TMap extends Record<string | number, string>>(
    selector: (root: SelectorNode<TCatalog>) => SelectorBranch<TPath, TMap>,
    ...args: ParamsArgs<MapEntryParams<TMap, TSyntaxId>>
  ): { readonly [K in keyof TMap]: LocalizedString };

  map<TPath extends ArrayMapPaths<TCatalog>, TResult>(
    key: TPath,
    cb: (
      item: MappedObjectItem<LookupPath<TCatalog, TPath> & readonly object[], TSyntaxId>,
      index: number,
    ) => TResult,
  ): readonly TResult[];

  map<TPath extends string, TArr extends readonly object[], TResult>(
    selector: (root: SelectorNode<TCatalog>) => SelectorLeaf<TPath, TArr>,
    cb: (item: MappedObjectItem<TArr, TSyntaxId>, index: number) => TResult,
  ): readonly TResult[];

  match<
    TPath extends MapPaths<TCatalog>,
    TVal extends keyof LookupPath<TCatalog, TPath> & (string | number),
  >(
    key: TPath,
    value: TVal,
    ...args: ParamsArgs<
      UnionToIntersection<
        TVal extends unknown
          ? InferSyntaxParams<TSyntaxId, SafeStringAt<LookupPath<TCatalog, TPath>, TVal>>
          : never
      >
    >
  ): LocalizedString;

  match<
    TPath extends string,
    TMap extends Record<string | number, string>,
    TVal extends keyof TMap & (string | number),
  >(
    selector: (root: SelectorNode<TCatalog>) => SelectorBranch<TPath, TMap>,
    value: TVal,
    ...args: ParamsArgs<
      UnionToIntersection<
        TVal extends unknown ? InferSyntaxParams<TSyntaxId, SafeStringAt<TMap, TVal>> : never
      >
    >
  ): LocalizedString;

  scope<TScope extends ScopePaths<TCatalog>>(
    namespace: TScope,
  ): TranslationFn<LookupPath<TCatalog, TScope>, TSyntaxId>;
}

export interface IntlInstance<
  TCatalog,
  TLocale extends string,
  TSyntaxId extends string = "simple",
> {
  readonly t: TranslationFn<TCatalog, TSyntaxId>;
  getLocale(): TLocale;
  setLocale(locale: TLocale): Promise<void>;
  preloadLocale(locale: TLocale): Promise<void>;
  loadNamespace(namespace: string, locale?: TLocale): Promise<void>;
  subscribe(listener: (locale: TLocale) => void): () => void;
}
