import { afterEach, describe, expect, it, vi } from "vitest";
import { defineI18n } from "../../src/core/index.js";
import { registry } from "../../src/core/namespace.js";
import { trustedCatalog } from "../../src/core/trust.js";
import { routeReads } from "../../src/internal/index.js";
import {
  loadWithWords,
  namespaces,
  preloadNamespaces,
  wordsFiles,
  wordsGroups,
} from "../../src/namespace/index.js";
import { flush, inBrowser } from "../helpers/namespaces.js";

// A build's entry names the words files of the namespaces its lazy pages read, not each
// namespace's definition: the files are read ahead, and a namespace loads once its page defined it.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  registry().watchers.clear();
});

const FILES: Record<string, unknown> = {
  "typedintl-en-aa.json": {
    w: { "wg:chart": { title: "Chart" }, "wg:legend": { title: "Legend" } },
  },
  "typedintl-th-aa.json": {
    w: { "wg:chart": { title: "แผนภูมิ" }, "wg:legend": { title: "คำอธิบาย" } },
  },
  "typedintl-en-bb.json": { w: { "wg:table": { title: "Table" } } },
  "typedintl-th-bb.json": { w: { "wg:table": { title: "ตาราง" } } },
};

/** The build's lists of words files: a group is one of them, by its place. */
const LISTS = ["typedintl-*-aa,bb", "typedintl-*-aa", "typedintl-*-bb", "typedintl-*-zz", ""];
const AT = { both: "0", aa: "1", bb: "2", zz: "3", none: "4" } as const;

/** A browser app of a build with words files, and the files it read. */
function browserApp(prefix: string) {
  const reads: string[] = [];
  const gates = new Map<string, Promise<void>>();
  const files = Object.fromEntries(
    Object.entries(FILES).map(([name, data]) => [
      name,
      JSON.parse(JSON.stringify(data).replaceAll("wg:", `${prefix}:`)),
    ]),
  );
  // As the build's loader module reads: a file once, for the namespaces and the groups.
  const cache = new Map<string, Promise<unknown>>();
  const read = (file: string): Promise<unknown> => {
    let reading = cache.get(file);
    if (reading === undefined) {
      reading = (async () => {
        reads.push(file);
        await gates.get(file);
        if (!(file in files)) throw new Error(`no ${file}`);
        const found: unknown = files[file];
        return found;
      })();
      cache.set(file, reading);
    }
    return reading;
  };
  const define = wordsFiles(read, ["en", "th"], trustedCatalog);
  const asked = { lists: 0 };
  const group = wordsGroups(read, ["en", "th"], () => {
    asked.lists++;
    return Promise.resolve(LISTS);
  });
  const i18n = inBrowser(() => defineI18n({ load: namespaces(), locales: ["en", "th"] }));
  vi.stubGlobal("window", {});
  return { asked, define, gates, group, i18n, reads };
}

type RouteOption = (context?: Record<string, unknown>) => unknown;

interface FakeRoute {
  id: string;
  options: { beforeLoad?: RouteOption; loader?: RouteOption };
}

describe("a words-files group", () => {
  it("reads each of its files once, in the page's locale, without a definition", async () => {
    const { group, i18n, reads } = browserApp("g1");
    await i18n.intl.setLocale("th");
    preloadNamespaces([group(AT.both)]);
    preloadNamespaces([group(AT.aa)]);
    await flush();
    expect(reads.toSorted()).toEqual(["typedintl-th-aa.json", "typedintl-th-bb.json"]);
  });

  it("waits for the page's locale, so a visitor of another locale reads no default file", async () => {
    const { group, i18n, reads } = browserApp("g2");
    preloadNamespaces([group(AT.aa)]);
    await flush();
    expect(reads).toEqual([]);
    await i18n.intl.setLocale("th");
    await flush();
    expect(reads).toEqual(["typedintl-th-aa.json"]);
  });

  it("loads a namespace as soon as its page defines it, with no second read", async () => {
    const { define, group, i18n, reads } = browserApp("g3");
    await i18n.intl.setLocale("th");
    preloadNamespaces([group(AT.aa)]);
    await flush();
    // The page's chunk evaluates: its definition.
    const chart = define("g3:chart", "typedintl-*-aa");
    await flush();
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
    expect(reads).toEqual(["typedintl-th-aa.json"]);
  });

  it("loads at once a namespace that was defined already, and nothing twice", async () => {
    const { define, group, i18n, reads } = browserApp("g4");
    await i18n.intl.setLocale("th");
    const chart = define("g4:chart", "typedintl-*-aa");
    preloadNamespaces([group(AT.aa)]);
    await flush();
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
    const load = vi.spyOn(i18n.intl, "loadNamespace");
    preloadNamespaces([group(AT.aa)]);
    await flush();
    expect(load).not.toHaveBeenCalled();
    expect(reads).toEqual(["typedintl-th-aa.json"]);
  });

  it("does nothing on a server", async () => {
    const { group, i18n, reads } = browserApp("g5");
    vi.unstubAllGlobals();
    await i18n.intl.setLocale("th");
    preloadNamespaces([group(AT.aa)]);
    await flush();
    expect(reads).toEqual([]);
  });

  it("asks for the build's lists once, when the first group loads", async () => {
    const { asked, group, i18n } = browserApp("g10");
    expect(asked.lists).toBe(0);
    await i18n.intl.setLocale("th");
    preloadNamespaces([group(AT.aa), group(AT.bb)]);
    await flush();
    expect(asked.lists).toBeGreaterThan(0);
  });

  it("an empty list names no file", async () => {
    const { group, i18n, reads } = browserApp("g6");
    await i18n.intl.setLocale("th");
    preloadNamespaces([group(AT.none)]);
    await flush();
    expect(reads).toEqual([]);
  });

  it("loadWithWords hands the module over once the namespaces it defined loaded", async () => {
    const { define, gates, group, i18n } = browserApp("g7");
    await i18n.intl.setLocale("th");
    const gate = Promise.withResolvers<void>();
    gates.set("typedintl-th-aa.json", gate.promise);
    let chart: ReturnType<typeof define> | undefined;
    // What the plugin makes of `import("./chart")`: the files beside it, the definition in it.
    const module = loadWithWords(() => {
      preloadNamespaces([group(AT.aa)]);
      return Promise.resolve()
        .then(() => {
          chart = define("g7:chart", "typedintl-*-aa");
          return { draw: "chart" };
        })
        .then(group.settled(AT.aa));
    });
    let done = false;
    void module.finally(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);
    gate.resolve();
    await expect(module).resolves.toEqual({ draw: "chart" });
    // Read synchronously, right after: the words are there.
    if (chart === undefined) throw new TypeError("not defined");
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
  });

  it("an import waits for its own group's words, not for another page's that are slow", async () => {
    const { define, gates, group, i18n } = browserApp("g7b");
    await i18n.intl.setLocale("th");
    // Page B's file never arrives while page A loads.
    gates.set("typedintl-th-bb.json", Promise.withResolvers<void>().promise);
    const slow = loadWithWords(() => {
      preloadNamespaces([group(AT.bb)]);
      return Promise.resolve({ page: "b" }).then(group.settled(AT.bb));
    });
    let slowDone = false;
    void slow.finally(() => {
      slowDone = true;
    });
    await flush();
    let chart: ReturnType<typeof define> | undefined;
    const page = loadWithWords(() => {
      preloadNamespaces([group(AT.aa)]);
      return Promise.resolve()
        .then(() => {
          chart = define("g7b:chart", "typedintl-*-aa");
          return { page: "a" };
        })
        .then(group.settled(AT.aa));
    });
    await expect(page).resolves.toEqual({ page: "a" });
    if (chart === undefined) throw new TypeError("not defined");
    expect(i18n.intl.t.scope(chart)("title")).toBe("แผนภูมิ");
    expect(slowDone).toBe(false);
  });

  it("loadWithWords rejects when a words file cannot be read", async () => {
    const { group, i18n } = browserApp("g8");
    await i18n.intl.setLocale("th");
    const module = loadWithWords(() => {
      preloadNamespaces([group(AT.zz)]);
      return Promise.resolve({ draw: "chart" }).then(group.settled(AT.zz));
    });
    await expect(module).rejects.toThrow("no typedintl-th-zz.json");
  });

  it("a route starts its component's files in the route's locale, and its loader waits for them", async () => {
    const { define, group, i18n, reads } = browserApp("g9");
    const table = define("g9:table", "typedintl-*-bb");
    const route = routeReads<FakeRoute>(
      { id: "/$locale/table", options: { loader: () => "rows" } },
      { loader: [] },
      [group(AT.bb)],
    );
    const context = { matches: [{ routeId: route.id, params: { locale: "th" } }] };
    await route.options.beforeLoad?.(context);
    expect(reads).toEqual(["typedintl-th-bb.json"]);
    // The loader's result waits for the words its component renders.
    await expect(route.options.loader?.(context)).resolves.toBe("rows");
    expect(i18n.forLocale("th").t.scope(table)("title")).toBe("ตาราง");
    expect(i18n.intl.getLocale()).toBe("en");
  });
});
