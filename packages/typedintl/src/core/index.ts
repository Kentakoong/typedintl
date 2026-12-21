/** Library version. */
export const TYPEDINTL_VERSION: string = __TYPEDINTL_VERSION__;

export { defineI18n, lazyMessages } from "./define.js";
export { defaultWords, defineMessages } from "./namespace.js";
export type {
  AssertLocales,
  CatalogPatternEntry,
  CatalogSource,
  NamespacesSource,
  DefaultLocaleOf,
  DefineI18nOptions,
  ErrorBindingLike,
  ErrorsConfig,
  ErrorsConfigEntry,
  GlobSource,
  I18n,
  I18nBase,
  I18nConfig,
  LazyCatalog,
  LoadKeys,
  LocaleOf,
  LocaleParity,
  PersistOption,
  PersistOptions,
  PreloadOptions,
  SyntaxName,
} from "./define-types.js";
export { catalogFromGlob, glob, type CatalogPattern, type GlobOptions } from "./glob.js";
export { composeCatalogs, msg, variableList } from "./helpers.js";
export { createIntl } from "./intl.js";
export { messagesOf } from "./messages.js";
export {
  createMissingReporter,
  relayMisses,
  type DroppedMissingReports,
  type MissingReport,
  type MissingReporterOptions,
} from "./missing-reporter.js";
export { escapingSyntax } from "./escape.js";
export {
  localeCookie,
  serializeLocaleCookie,
  type LocaleCookie,
  type SetLocaleCookieOptions,
} from "./locale-cookie.js";
export { canonicalizeLocale, matchLocale, type MatchLocaleOptions } from "./locale-match.js";
export { simpleSyntax } from "./syntax.js";
export { trustedCatalog } from "./trust.js";
export type {
  ArrayMapPaths,
  CatalogLoader,
  CatalogObject,
  CatalogValue,
  CreateIntlOptions,
  ExactParamsArgs,
  FormatContext,
  InferSyntaxParams,
  IntlInstance,
  IntlOf,
  KeyParams,
  KeyPaths,
  LeafPaths,
  ListPaths,
  LocaleShape,
  TranslationOf,
  BundledNamespace,
  Namespace,
  WordsOf,
  LocalizedString,
  LookupPath,
  MapPaths,
  MatchFn,
  MappedObjectItem,
  MessageDescriptor,
  MessageFn,
  Messages,
  MessagePart,
  MissingBehavior,
  MissingTranslationEvent,
  ParamKind,
  ParamFreeKeyOf,
  ParamsArgs,
  ParseSimpleParams,
  Register,
  RegisteredCatalog,
  RegisteredLocale,
  RegisteredSyntax,
  RichResult,
  ScopePaths,
  SelectorBranch,
  SelectorLeaf,
  SelectorNode,
  StrictParams,
  SyntaxAdapter,
  SyntaxId,
  SyntaxKeyMap,
  SyntaxParamMap,
  TagChildren,
  TagRenderers,
  TranslationFn,
  UnknownParam,
  VariableList,
} from "./types.js";
