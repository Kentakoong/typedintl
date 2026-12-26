"use client";

// Not in `internal.ts`: the server entry imports that one, and must not carry React's client hooks.
import { isFn, isObj } from "@typedintl/shared";
import * as React from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Namespace } from "../../core/types.js";
import type { IntlContextValue, NamespaceRecorder } from "./index.js";
/** The part of an error client the hook reads. */
interface ReadyClient {
  readonly ready: boolean;
  preload(): Promise<void>;
  subscribe(this: void, listener: () => void): () => void;
}

const isReadyClient = (client: unknown): client is ReadyClient =>
  typeof client === "object" &&
  client !== null &&
  isFn(Reflect.get(client, "preload")) &&
  isFn(Reflect.get(client, "subscribe"));

/**
 * The load each binding started for a suspending render (a suspended render loses its client, so
 * the client cannot hold it). It is dropped once the registry is loaded, or when the component
 * that waited unmounts with the registry still missing (a failed load), so the next mount tries
 * again but a render never starts a failed load again.
 */
const attempts = new WeakMap<object, Promise<void>>();

/** Same well-known symbol as `errors/client.ts`: a loader's client gives a sibling that has no registry yet. */
const HOLD = Symbol.for("typedintl.hold");

/** Same well-known symbol as `errors/client.ts`: on a held client, makes it follow the real one. */
const RELEASE = Symbol.for("typedintl.release");

const NEVER = (): (() => void) => () => undefined;

/** React 19 `use(promise)`; React 18 has none, and a promise could not suspend there. */
export function waitFor(promise: object, onReact18: string): unknown {
  const candidate: unknown = "use" in React ? React.use : undefined;
  if (!isFn(candidate)) throw new Error(onReact18);
  return candidate(promise);
}

const NO_REACT_19 =
  "[typedintl] useErrorClient({ suspense: true }) needs React 19 (on React 18, await errors.preload())";

/** A loader's client without `suspense`: the function giving its held sibling. */
function holdOf(ready: ReadyClient | undefined, suspense: boolean): (() => unknown) | undefined {
  const hold: unknown = ready !== undefined && !suspense ? Reflect.get(ready, HOLD) : undefined;
  return isFn(hold) ? () => Reflect.apply(hold, ready, []) : undefined;
}

/**
 * Effects run after hydration: from then on a client kept from a hydrating render (in an event
 * handler) gives the real results.
 */
function useReleaseOnMount(held: unknown): void {
  useEffect(() => {
    const release: unknown = isObj(held) ? Reflect.get(held, RELEASE) : undefined;
    if (isFn(release)) release();
  }, [held]);
}

/**
 * Makes a component render again when the client's registry arrives (a registry given as a
 * loader). It does not start the load: the client's first use does, or `preload()`. With
 * `suspense` it also waits for it (React 19). A load that failed is not waited for again: the
 * component renders the generic copy until a later `preload()` succeeds.
 *
 * @param binding - The binding the client came from.
 * @param client - The error client of a binding.
 * @param suspense - Wait for the registry.
 * @returns `client`.
 */
export function useReadyErrorClient(binding: object, client: unknown, suspense = false): unknown {
  const ready = isReadyClient(client) ? client : undefined;
  // Without `suspense`, the server and a hydrating browser read a loader's client as not ready (the
  // generic copy), loaded or not, so both render the same; the next render has the real messages.
  const hold = holdOf(ready, suspense);
  const isReady = useSyncExternalStore(
    ready?.subscribe ?? NEVER,
    () => ready?.ready ?? true,
    () => (hold === undefined ? (ready?.ready ?? true) : false),
  );
  // The promise this component waited for: React needs a component that called `use()` to call
  // it in every later render, so it does (a settled promise never suspends again).
  /* oxlint-disable react/refs -- The ref is read in render on purpose: see above. */
  const waited = useRef<Promise<void> | undefined>(undefined);
  let wait = waited.current;
  if (suspense && ready !== undefined && wait === undefined) {
    wait = attempts.get(binding);
    if (wait === undefined && !isReady) attempts.set(binding, (wait = ready.preload()));
  }
  if (wait !== undefined) waitFor(wait, NO_REACT_19);
  /* oxlint-enable react/refs */
  useEffect(() => {
    waited.current = wait;
    if (isReady) attempts.delete(binding);
    return () => {
      if (!isReady) attempts.delete(binding);
    };
  }, [binding, wait, isReady, waited]);
  const held = hold?.();
  useReleaseOnMount(held);
  return held !== undefined && !isReady ? held : client;
}

/** The error of a hook that waits for a promise or an unloaded namespace on React 18. */
export const needsReact19 = (who: string): string =>
  `[typedintl] ${who} needs React 19 to wait for a promise or an unloaded namespace (on React 18, preload it)`;

export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (isObj(value) || isFn(value)) && isFn(Reflect.get(value, "then"));

/**
 * Wait for `loading` (a promise while the namespace loads). A loaded namespace passes nothing to
 * `use()`: under `act`, React treats a render that passes any thenable to `use()` as one that
 * waits, even a settled one, and a render that time slicing cut short (a transition or a deferred
 * value, with a test's fake clock moved on) then never finishes. React's development check for a
 * component that suspended with `use()` and finished without it does not fire here: the tests in
 * `react-use.test.tsx` render each way a namespace loads and fail on any React warning.
 */
export function useNamespaceWait(loading: unknown, who: string, onReact18?: string): void {
  if (isThenable(loading)) waitFor(loading, onReact18 ?? needsReact19(who));
}

/**
 * Same well-known symbol as `namespace/runtime.ts`: `intl[ENSURE_NAMESPACE](namespace)` returns a promise
 * while a namespace (`@typedintl/core/namespace`) holding `namespace` still has to load.
 */
export const ENSURE_NAMESPACE = Symbol.for("typedintl.ensure");
/**
 * Same well-known symbol as `namespace/runtime.ts`: `intl[RETAIN_NAMESPACE](namespace)` marks a namespace
 * a mounted `useTranslations` reads (`""`: unscoped), until the function it returns is called; a
 * locale switch loads those first.
 */
export const RETAIN_NAMESPACE = Symbol.for("typedintl.retain");
/** Same well-known symbol as `core/intl.ts`: the key a namespace value reads under. */
const NAMESPACE_KEY = Symbol.for("typedintl.namespaceKey");
/** Same well-known symbol as `core/intl.ts`: per-namespace snapshot and subscription store. */
const SCOPE_STORE = Symbol.for("typedintl.scopeStore");

export interface ScopeStore {
  readonly getSnapshot: (namespace: string) => number;
  readonly subscribe: (namespace: string, listener: () => void) => () => void;
}

/** Per-namespace store on `intl`, or `undefined` on mocks / older copies of `@typedintl/core`. */
export function scopeStoreOf(intl: object): ScopeStore | undefined {
  const store: unknown = Reflect.get(intl, SCOPE_STORE);
  return isObj(store) && isFn(store["getSnapshot"]) && isFn(store["subscribe"])
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded above
      (store as ScopeStore)
    : undefined;
}

/** The key a namespace value reads under on `intl` (its id); `""` for no namespace. */
export function namespaceKeyOf(intl: object, namespace: unknown): string {
  if (namespace === undefined || namespace === null) return "";
  const keyOf: unknown = Reflect.get(intl, NAMESPACE_KEY);
  return isFn(keyOf) ? String(Reflect.apply(keyOf, intl, [namespace])) : "";
}

/**
 * Start loading the error namespaces' messages, keep them loaded while mounted and record them for
 * the page, as `useTranslations(namespace)` does for one namespace. The component renders again
 * when they arrive; with `suspense` the render waits for the first one still loading.
 */
export function useErrorNamespacesOf(
  intl: IntlContextValue["intl"],
  namespaceSet: NamespaceRecorder | undefined,
  values: readonly Namespace[],
  suspense: boolean,
): void {
  const keys = values.map((value) => namespaceKeyOf(intl, value)).filter(Boolean);
  const joined = keys.join("\n");
  const scopeStore = joined === "" ? undefined : scopeStoreOf(intl);
  const subscribe = (listener: () => void): (() => void) => {
    if (!scopeStore) return intl.subscribe(listener);
    const offs = joined.split("\n").map((key) => scopeStore.subscribe(key, listener));
    return () => {
      for (const off of offs) off();
    };
  };
  const getSnapshot = (): number => {
    if (!scopeStore) return intl.getSnapshot();
    let version = 0;
    for (const key of joined.split("\n")) version += scopeStore.getSnapshot(key);
    return version;
  };
  // Re-render when one of these error namespaces loads or the locale changes.
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const retain: unknown = Reflect.get(intl, RETAIN_NAMESPACE);
  useEffect(() => {
    if (!isFn(retain)) return undefined;
    // No namespace keys (none resolved): nothing to keep loaded.
    const releases: unknown[] = joined === "" ? [] : joined.split("\n").map((key) => retain(key));
    return () => {
      for (const release of releases) if (isFn(release)) release();
    };
  }, [retain, joined]);
  // Every namespace starts loading now.
  const ensure: unknown = Reflect.get(intl, ENSURE_NAMESPACE);
  const loading = isFn(ensure) ? keys.map((key): unknown => ensure(key)) : [];
  // On the server and while hydrating the messages are waited for too (as `useTranslations` does),
  // so the first browser render has the words the server rendered with.
  const hydrating = useSyncExternalStore(
    NEVER,
    () => false,
    () => true,
  );
  useNamespaceWait(
    suspense || hydrating ? loading.find((value) => isThenable(value)) : undefined,
    suspense ? "useErrorClient({ suspense: true })" : "useErrorClient()",
    suspense
      ? undefined
      : "[typedintl] useErrorClient() needs React 19 to wait for an unloaded error namespace while server rendering or hydrating (on React 18, preload the namespace first, for example with `await intl.loadNamespace(namespace)`)",
  );
  for (const key of keys) namespaceSet?.record(intl.getLocale(), key);
}
