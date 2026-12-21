import { isObj } from "@typedintl/shared";
import { defineNamespace, registry, type HandleState } from "../core/namespace.js";
import type { Namespace } from "../core/types.js";

/** What {@link wordsGroups} returns. */
export interface WordsGroups {
  /**
   * The words files of the namespaces some lazy code reads, as a namespace: loading it in a
   * locale reads the files and loads each namespace they hold, in that locale.
   *
   * @param at - The list's place among the build's lists.
   * @returns What `preloadNamespaces` and a route's reads take in place of the namespaces.
   */
  (at: string): Namespace<never>;
  /**
   * Resolves `value` once every load a group started has settled: after a module evaluated, its
   * namespaces read synchronously.
   */
  settled: <TValue>(value: TValue) => Promise<TValue>;
}

/** The most ids of namespaces waited for that are remembered: an app's lazy pages hold fewer. */
const MAX_WANTED = 10_000;

/**
 * The words files of the namespaces that lazy code reads, for code that loads them ahead without
 * the namespaces' definitions: the entry of a large app's build, which holds a number for each
 * lazy page in place of every definition the page reads. Written by the `typedintl()` plugin, not
 * by hand; only a build that names words files imports it.
 *
 * A group is a namespace without words. Loading it in a locale reads its files (which the
 * namespaces' own loads then find read) and loads, in that locale, each namespace the files hold:
 * now when a module defined it already, else as soon as one does.
 *
 * @param read - Reads a words file once: the parsed file, the same one the namespaces are given.
 * @param locales - The app's locales.
 * @param lists - The build's lists of files, loaded when the first group is: each the files'
 *   stems separated by commas, the first whole, the others by what follows its last `-`
 *   (`"typedintl-*-3fa9c2d1,77b0c4e2"`).
 * @returns The groups, by their place in `lists`.
 */
export function wordsGroups(
  read: (file: string) => Promise<unknown>,
  locales: readonly string[],
  lists: () => Promise<readonly string[]>,
): WordsGroups {
  /** Namespaces a group holds that no module defined yet: id → the locales to load them in. */
  const wanted = new Map<string, Set<string>>();
  /** Loads in flight: the groups' own, and those of the namespaces they hold. */
  const pending = new Set<Promise<unknown>>();
  const groups = new Map<string, Namespace<never>>();
  const track = (loading: Promise<unknown> | undefined): void => {
    if (loading === undefined) return;
    // A failed load is the namespace's own to report (its render asks again).
    const settled: Promise<unknown> = loading.then(
      () => pending.delete(settled),
      () => pending.delete(settled),
    );
    pending.add(settled);
  };
  const load = (state: HandleState, locale: string): void => {
    for (const watcher of registry().watchers) track(watcher.load?.(state, () => [locale]));
  };
  let watching = false;
  /** Loads a namespace a group waited for, once a module defines it. */
  const watch = (): void => {
    if (watching) return;
    watching = true;
    registry().watchers.add({
      define: (state) => {
        const found = wanted.get(state.id);
        if (found === undefined) return;
        wanted.delete(state.id);
        for (const locale of found) load(state, locale);
      },
      preload: () => undefined,
      replace: () => undefined,
    });
  };
  const open = async (at: string, locale: string): Promise<{ default: object }> => {
    const [first = "", ...hashes] = ((await lists())[Number(at)] ?? "").split(",");
    const prefix = first.slice(0, first.lastIndexOf("-") + 1);
    const stems = first === "" ? [] : [first, ...hashes.map((hash) => prefix + hash)];
    const files = await Promise.all(stems.map((stem) => read(`${stem.replace("*", locale)}.json`)));
    watch();
    for (const file of files) {
      const words = isObj(file) ? file["w"] : undefined;
      for (const id of isObj(words) ? Object.keys(words) : []) {
        const state = registry().byId.get(id);
        if (state !== undefined) load(state, locale);
        else if (wanted.has(id) || wanted.size < MAX_WANTED) {
          wanted.set(id, (wanted.get(id) ?? new Set<string>()).add(locale));
        }
      }
    }
    return { default: {} };
  };
  const group = (at: string): Namespace<never> => {
    let found = groups.get(at);
    if (found === undefined) {
      const loaders: Record<string, () => Promise<unknown>> = {};
      for (const locale of locales) {
        loaders[locale] = () => {
          const opening = open(at, locale);
          track(opening);
          return opening;
        };
      }
      groups.set(at, (found = defineNamespace(`\0typedintl-files:${at}`, loaders)));
    }
    return found;
  };
  group.settled = async <TValue>(value: TValue): Promise<TValue> => {
    // A load that settles may have started others (a group's own starts its namespaces').
    // oxlint-disable-next-line no-await-in-loop -- Until nothing is in flight.
    while (pending.size > 0) await Promise.all(pending);
    return value;
  };
  return group;
}
