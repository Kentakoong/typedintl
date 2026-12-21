"use client";

// Not in `internal.ts`: the server entry imports that one, and must not carry React's client hooks.
import { isFn } from "@typedintl/shared";
import * as React from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";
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

const NEVER = (): (() => void) => () => undefined;

/** React 19 `use(promise)`; React 18 has none, and a promise could not suspend there. */
export function waitFor(promise: object, onReact18: string): unknown {
  const candidate: unknown = "use" in React ? React.use : undefined;
  if (!isFn(candidate)) throw new Error(onReact18);
  return candidate(promise);
}

const NO_REACT_19 =
  "[typedintl] useErrorClient({ suspense: true }) needs React 19 (on React 18, await errors.preload())";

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
  const isReady = useSyncExternalStore(
    ready?.subscribe ?? NEVER,
    () => ready?.ready ?? true,
    () => ready?.ready ?? true,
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
  return client;
}
