import { isArr, isObj, isSafeKey } from "@typedintl/shared";
import * as React from "react";
import type { ReactNode } from "react";
import { type HandleState, handleState, wordsOfModule } from "../../core/namespace.js";
import type { IRMessage } from "../../syntax/icu/ir.js";
import { getCompiled } from "../../syntax/icu/registry.js";
import { retypeAtBoundary } from "../react/internal.js";
import { NamespaceWords } from "./words.js";

// A route segment's words, sent with its RSC payload (server only): `withTypedintl` wraps each App
// Router segment whose Client Components import namespaces with `withRouteWords` (server.ts).

/** Precompiled ICU messages (from the realm-global registry) for every message under `node`. */
export function collectCompiled(
  node: unknown,
  out: Record<string, unknown>,
): Record<string, unknown> {
  if (typeof node === "string") {
    const ir = isSafeKey(node) && !Object.hasOwn(out, node) ? getCompiled(node) : undefined;
    if (ir !== undefined) out[node] = ir;
  } else if (isObj(node) || isArr(node)) {
    for (const value of Object.values(node)) collectCompiled(value, out);
  }
  return out;
}

/**
 * Whether every message under `node` has precompiled ICU in the realm-global registry, collecting
 * them into `out`: a client without the parser formats nothing else.
 */
function compiledInto(node: unknown, out: Record<string, IRMessage>): boolean {
  if (typeof node === "string") {
    // Plain text formats without a parse (the ICU engine's test).
    if (!/[<{}'\\]/u.test(node) || Object.hasOwn(out, node)) return true;
    const ir = isSafeKey(node) ? getCompiled(node) : undefined;
    if (ir !== undefined) out[node] = ir;
    return ir !== undefined;
  }
  return (
    !(isObj(node) || isArr(node)) || Object.values(node).every((value) => compiledInto(value, out))
  );
}

/** The first value of a route's `params` that is a locale the namespaces have words for. */
function localeOfParams(params: unknown, states: readonly HandleState[]): string | undefined {
  if (!isObj(params)) return undefined;
  return Object.values(params).find(
    (value): value is string =>
      typeof value === "string" &&
      states.some((state) => state.loaders !== undefined && Object.hasOwn(state.loaders, value)),
  );
}

interface RouteWordsProps {
  readonly params: unknown;
  readonly namespaces: readonly unknown[];
  readonly compiled: boolean;
  readonly requestLocale: () => string | undefined;
}

/**
 * The words of a route segment's namespaces in the request's locale (the route's `[locale]`
 * param, else the request scope's), for {@link NamespaceWords} to hand to the browser's runtime.
 */
async function RouteWords({
  params,
  namespaces,
  compiled,
  requestLocale,
}: RouteWordsProps): Promise<ReactNode> {
  const states = namespaces.flatMap((namespace) => handleState(namespace) ?? []);
  if (states.length === 0) return null;
  const locale = localeOfParams(await params, states) ?? requestLocale();
  if (locale === undefined) return null;
  const words: Record<string, object> = {};
  const icu: Record<string, IRMessage> = {};
  await Promise.all(
    states.map(async (state) => {
      const load = state.loaders?.[locale];
      const found = load === undefined ? undefined : wordsOfModule(await load());
      // A namespace the client could not format (no precompiled messages) loads there as before.
      if (isObj(found) && (!compiled || compiledInto(found, icu))) words[state.id] = found;
    }),
  );
  if (Object.keys(words).length === 0) return null;
  return React.createElement(NamespaceWords, compiled ? { locale, words, icu } : { locale, words });
}

/**
 * Wraps the route segment `Route` so that it also sends the words of `namespaces` (the ones its
 * Client Components import), formatted by the browser as `compiled` says.
 */
export type WithRouteWords = <TProps extends object>(
  Route: (props: TProps) => ReactNode | Promise<ReactNode>,
  namespaces: readonly unknown[],
  compiled: boolean,
) => (props: TProps) => ReactNode;

/**
 * `withRouteWords` for the request locale `requestLocale` reads: wraps a route segment so that it
 * also renders {@link RouteWords} for the namespaces its Client Components import.
 *
 * @param requestLocale - The request's locale, when the route's params name none.
 * @returns `withRouteWords(Route, namespaces, compiled)`: `Route`, with the words.
 */
export function routeWordsFor(requestLocale: () => string | undefined): WithRouteWords {
  return function withRouteWords<TProps extends object>(
    Route: (props: TProps) => ReactNode | Promise<ReactNode>,
    namespaces: readonly unknown[],
    compiled: boolean,
  ): (props: TProps) => ReactNode {
    return function TypedintlRoute(props) {
      const params: unknown = Reflect.get(props, "params");
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(RouteWords, { params, namespaces, compiled, requestLocale }),
        React.createElement(retypeAtBoundary<React.FC<TProps>>(Route), props),
      );
    };
  };
}
