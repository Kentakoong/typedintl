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

/** The server's ICU parser (`parseICU`), when it has one and the browser does not. */
export type RouteParser = (template: string) => { readonly ir: IRMessage };

/** A message's IR, by {@link RouteParser}. */
type Parse = (template: string) => IRMessage;

/** `parse(template)`, or `undefined` when the message does not parse. */
function parsed(parse: Parse, template: string): IRMessage | undefined {
  try {
    return parse(template);
  } catch {
    return undefined;
  }
}

/**
 * Whether every message under `node` has precompiled ICU (in the realm-global registry, else
 * parsed by `parse`), collecting them into `out`: a client without the parser formats nothing else.
 */
function compiledInto(
  node: unknown,
  out: Record<string, IRMessage>,
  parse: Parse | undefined,
): boolean {
  if (typeof node === "string") {
    // Plain text formats without a parse (the ICU engine's test).
    if (!/[<{}'\\]/u.test(node) || Object.hasOwn(out, node)) return true;
    if (!isSafeKey(node)) return false;
    const ir = getCompiled(node) ?? (parse === undefined ? undefined : parsed(parse, node));
    if (ir !== undefined) out[node] = ir;
    return ir !== undefined;
  }
  return (
    !(isObj(node) || isArr(node)) ||
    Object.values(node).every((value) => compiledInto(value, out, parse))
  );
}

/** Whether the namespaces have words in `locale`. */
const hasWords = (states: readonly HandleState[], locale: unknown): locale is string =>
  typeof locale === "string" &&
  states.some((state) => state.loaders !== undefined && Object.hasOwn(state.loaders, locale));

/**
 * The request's locale, else the route's `locale` param (the App Router's `[locale]` segment), when
 * the namespaces have words in it. Another param is never read: `/search/de` searches for "de".
 */
function routeLocale(
  params: unknown,
  states: readonly HandleState[],
  requestLocale: () => string | undefined,
): string | undefined {
  const fromRequest = requestLocale();
  if (hasWords(states, fromRequest)) return fromRequest;
  const fromParams: unknown = isObj(params) ? params["locale"] : undefined;
  return hasWords(states, fromParams) ? fromParams : undefined;
}

/**
 * How the browser formats a route's words: `false` with the ICU parser, `true` from precompiled
 * ICU only (the server's registry has it), or the server's `parseICU` when only the browser is
 * precompiled (`precompile: "client"`): it compiles what the registry lacks. `withTypedintl` passes
 * the parser the server compilation already bundles, so this module never imports one.
 */
export type RouteCompiled = boolean | RouteParser;

interface RouteWordsProps {
  readonly params: unknown;
  readonly namespaces: readonly unknown[];
  readonly compiled: RouteCompiled;
  readonly requestLocale: () => string | undefined;
}

/**
 * The words of a route segment's namespaces in the request's locale (the request scope's, else
 * the route's `[locale]` param), for {@link NamespaceWords} to hand to the browser's runtime.
 */
async function RouteWords({
  params,
  namespaces,
  compiled,
  requestLocale,
}: RouteWordsProps): Promise<ReactNode> {
  const states = namespaces.flatMap((namespace) => handleState(namespace) ?? []);
  if (states.length === 0) return null;
  const locale = routeLocale(await params, states, requestLocale);
  if (locale === undefined) return null;
  const words: Record<string, object> = {};
  const icu: Record<string, IRMessage> = {};
  // Only a server compilation of `precompile: "client"` keeps the parser: there it compiles what
  // the registry lacks. Elsewhere the parser stays out of the server's code.
  const parse: Parse | undefined =
    typeof compiled === "function" ? (template) => compiled(template).ir : undefined;
  await Promise.all(
    states.map(async (state) => {
      const load = state.loaders?.[locale];
      const found = load === undefined ? undefined : wordsOfModule(await load());
      // A namespace the client could not format (no precompiled messages) loads there as before.
      if (isObj(found) && (compiled === false || compiledInto(found, icu, parse))) {
        words[state.id] = found;
      }
    }),
  );
  if (Object.keys(words).length === 0) return null;
  return React.createElement(
    NamespaceWords,
    compiled === false ? { locale, words } : { locale, words, icu },
  );
}

/**
 * Wraps the route segment `Route` so that it also sends the words of `namespaces` (the ones its
 * Client Components import), formatted by the browser as `compiled` says.
 */
export type WithRouteWords = <TProps extends object>(
  Route: (props: TProps) => ReactNode | Promise<ReactNode>,
  namespaces: readonly unknown[],
  compiled: RouteCompiled,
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
    compiled: RouteCompiled,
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
