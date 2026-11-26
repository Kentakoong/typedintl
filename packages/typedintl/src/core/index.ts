export const TYPEDINTL_VERSION = "0.0.0" as const;

export { composeCatalogs, msg, variableList } from "./helpers.js";
export { createIntl, createTestIntl, type TestIntlOptions } from "./intl.js";
export { simpleSyntax } from "./syntax.js";
export type {
  ArrayMapPaths,
  CatalogLoader,
  CatalogObject,
  CatalogValue,
  CreateIntlOptions,
  InferSyntaxParams,
  IntlInstance,
  LeafPaths,
  ListPaths,
  LocaleShape,
  LocalizedString,
  LookupPath,
  MapPaths,
  MappedObjectItem,
  MessageDescriptor,
  MessagePart,
  MissingTranslationEvent,
  ParamsArgs,
  ParseSimpleParams,
  ScopePaths,
  SelectorBranch,
  SelectorLeaf,
  SelectorNode,
  SyntaxAdapter,
  SyntaxId,
  SyntaxParamMap,
  TranslationFn,
  VariableList,
} from "./types.js";
