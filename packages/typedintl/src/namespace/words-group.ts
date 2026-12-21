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
   * What resolves a value once every load the groups at `ats` started has settled (their files,
   * and the namespaces those hold): after a module evaluated, its namespaces read synchronously.
   * The loads of other groups are not waited for: another page's slow words hold nothing back.
   */
  settled: (...ats: readonly string[]) => <TValue>(value: TValue) => Promise<TValue>;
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
  /**
   * Namespaces a group holds that no module defined yet: id → the groups that wait for them, each
   * with the locale to load them in (`at\0locale`).
   */
  const wanted = new Map<string, Set<string>>();
  const { track, settled } = inFlight();
  const groups = new Map<string, Namespace<never>>();
  const load = (state: HandleState, locale: string, at: string): void => {
    for (const watcher of registry().watchers)
      track(
        at,
        watcher.load?.(state, () => [locale]),
      );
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
        for (const waiting of found) {
          const [at = "", locale = ""] = waiting.split("\0");
          load(state, locale, at);
        }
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
        if (state !== undefined) load(state, locale, at);
        else if (wanted.has(id) || wanted.size < MAX_WANTED) {
          wanted.set(id, (wanted.get(id) ?? new Set<string>()).add(`${at}\0${locale}`));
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
          track(at, opening);
          return opening;
        };
      }
      groups.set(at, (found = defineNamespace(`\0typedintl-files:${at}`, loaders)));
    }
    return found;
  };
  group.settled = settled;
  return group;
}

/** The loads in flight, by group: its own, and those of the namespaces it holds. */
function inFlight(): {
  readonly track: (at: string, loading: Promise<unknown> | undefined) => void;
  readonly settled: WordsGroups["settled"];
} {
  const pending = new Map<string, Set<Promise<unknown>>>();
  const pendingOf = (at: string): Set<Promise<unknown>> => {
    let found = pending.get(at);
    if (found === undefined) pending.set(at, (found = new Set()));
    return found;
  };
  const loadsOf = (ats: readonly string[]): Promise<unknown>[] => {
    const loads: Promise<unknown>[] = [];
    for (const at of ats) loads.push(...pendingOf(at));
    return loads;
  };
  return {
    track: (at, loading) => {
      if (loading === undefined) return;
      const own = pendingOf(at);
      // A failed load is the namespace's own to report (its render asks again).
      const forget = (): boolean => own.delete(done);
      const done: Promise<unknown> = loading.then(forget, forget);
      own.add(done);
    },
    settled:
      (...ats) =>
      async (value) => {
        // A load that settles may have started others (a group's own starts its namespaces').
        for (let loads = loadsOf(ats); loads.length > 0; loads = loadsOf(ats)) {
          // oxlint-disable-next-line no-await-in-loop -- Until nothing of these groups is in flight.
          await Promise.all(loads);
        }
        return value;
      },
  };
}
