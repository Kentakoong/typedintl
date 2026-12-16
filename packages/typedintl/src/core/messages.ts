import type { Messages, TranslationFn } from "./types.js";

type LooseT = ((key: string, params?: unknown) => unknown) & {
  match: (key: string, value: string | number, params?: unknown) => unknown;
};

/**
 * Nodes a view keeps, far past any catalog; past it the tree is dropped and rebuilt on access (only
 * reachable through computed property names).
 */
const MAX_NODES = 65_536;

/**
 * Property names that are not message paths: `then` (a view is not a promise) and the conversions
 * `String()` and template literals look up (`Symbol.toPrimitive` is a symbol, so excluded too).
 */
const isPath = (name: string | symbol): name is string =>
  typeof name === "string" && name !== "then" && name !== "toString" && name !== "valueOf";

/**
 * A property-access view of `t`: `m.home.title()` is `t("home.title")`, `m.greeting({ name })` is
 * `t("greeting", { name })`, and a flat string map is callable as `t.match`
 * (`m.status(404, params)` is `t.match("status", 404, params)`). Same lookups, fallbacks and
 * `onMissing` reports as `t`, which it calls. Each message's params are typed once per key instead
 * of per call, so it type-checks faster than `t("key")` on large catalogs.
 *
 * Accessing `then` returns `undefined` (so a view is never mistaken for a promise), and so do
 * `toString`, `valueOf` and symbol keys (so `${m.title}` throws instead of printing
 * `"title.toString"`); use `t("then")` for a message keyed `then`. Arrays and syntax-specific virtual keys (i18next
 * plural base keys) are not part of the view: use `t`.
 *
 * @param t - A translation function (`intl.t`, `useTranslations()`, `t.scope("ns")`).
 * @returns The view; nodes are created lazily and cached per path.
 * @example
 * ```ts
 * const m = messagesOf(intl.t);
 * m.greeting({ name: "Ada" }); // t("greeting", { name: "Ada" })
 * m.errors.status(404); // t.match("errors.status", 404)
 * ```
 */
export function messagesOf<TCatalog, TSyntaxId extends string, TRich = never>(
  t: TranslationFn<TCatalog, TSyntaxId, TRich>,
): Messages<TCatalog, TSyntaxId, TRich> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The view calls `t` with keys built from property names
  const call = t as unknown as LooseT;
  let count = 0;
  let top = new Map<string, unknown>();
  /** The node for `key` under `parent` (a child per property name, so no path string per read). */
  const child = (parent: Map<string, unknown>, base: string, prop: string): unknown => {
    let found = parent.get(prop);
    if (found === undefined) {
      // Past the ceiling, start a new tree; nodes already handed out keep working.
      if (++count > MAX_NODES) {
        count = 1;
        top = new Map();
      }
      const key = base === "" ? prop : `${base}.${prop}`;
      const children = new Map<string, unknown>();
      // An arrow function target: no `prototype`, so every property read reaches the trap.
      const format = (first?: unknown, params?: unknown): unknown =>
        typeof first === "string" || typeof first === "number"
          ? call.match(key, first, params)
          : call(key, first);
      found = new Proxy(format, {
        get: (_, name) => (isPath(name) ? child(children, key, name) : undefined),
      });
      parent.set(prop, found);
    }
    return found;
  };
  const root = new Proxy(
    {},
    {
      get: (_, name) => (isPath(name) ? child(top, "", name) : undefined),
    },
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- A proxy cannot be typed structurally
  return root as Messages<TCatalog, TSyntaxId, TRich>;
}
