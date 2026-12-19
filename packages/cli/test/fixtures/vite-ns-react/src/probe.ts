/** What an import of a namespace module became: its id and the locales it has a loader for. */
export interface NamespaceInfo {
  readonly id: string;
  readonly locales: readonly string[];
}

const HANDLE = Symbol.for("typedintl.namespace");

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/**
 * The id and loaders of a namespace handle. Without a plugin an import is the default locale's
 * words: an anonymous id (`#<n>`) and no loaders.
 */
export function namespaceInfo(value: unknown): NamespaceInfo | undefined {
  const state: unknown = isObject(value) ? Reflect.get(value, HANDLE) : undefined;
  if (!isObject(state)) return undefined;
  const id: unknown = Reflect.get(state, "id");
  const loaders: unknown = Reflect.get(state, "loaders");
  return {
    id: typeof id === "string" ? id : "",
    locales: isObject(loaders) ? Object.keys(loaders).toSorted() : [],
  };
}
