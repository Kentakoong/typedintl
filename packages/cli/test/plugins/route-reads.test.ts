import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeRoute,
  type AnalyzeOptions,
  reactRouterRouteFiles,
} from "../../src/plugins/route-reads.js";

// Which imports a route module's code outside components reaches: the plugin loads the namespaces
// behind them before that code runs. Components are left out: `useTranslations` waits for its own.

const BOTH: AnalyzeOptions = { reactRouterRoute: undefined, server: undefined };
const analyze = (code: string, options = BOTH) => analyzeRoute(code, "/app/route.js", options);

describe("analyzeRoute: TanStack routes", () => {
  it("follows the options but the components, through the module's own functions", () => {
    const route = analyze(`
      import { createFileRoute } from "@tanstack/react-router";
      import checkout from "#locales/checkout";
      import account from "#locales/account";
      import { notice } from "./notice";
      import { Badge } from "./badge";
      const titleOf = (locale) => tOf(locale, checkout)("title");
      function tOf(locale, ns) { return i18n.forLocale(locale).t.scope(ns); }
      import { i18n } from "./i18n";
      export const Route = createFileRoute("/$locale/checkout")({
        loader: ({ context }) => ({ notice: notice(context.locale) }),
        head: ({ match }) => ({ meta: [{ title: titleOf(match.context.locale) }] }),
        component: () => Badge(account, Route.useLoaderData()),
        errorComponent: Badge,
      });
    `);
    expect(route).toMatchObject({ kind: "tanstack", route: "Route" });
    expect(route?.specifiers).toEqual(
      expect.arrayContaining(["./notice", "#locales/checkout", "./i18n"]),
    );
    expect(route?.specifiers).not.toContain("#locales/account");
    expect(route?.specifiers).not.toContain("./badge");
    // By option: the loader and the head wait for their own.
    expect(route?.options?.loader).toEqual(["./notice"]);
    expect(route?.options?.head).toEqual(expect.arrayContaining(["#locales/checkout", "./i18n"]));
  });

  it("puts what other options reach under other, and a spread's under beforeLoad", () => {
    const route = analyze(`
      import { createFileRoute } from "@tanstack/react-router";
      import { search } from "./search";
      import { shared } from "./shared";
      export const Route = createFileRoute("/a")({ validateSearch: search, ...shared });
    `);
    expect(route?.options).toEqual({ other: ["./search"], beforeLoad: ["./shared"] });
  });

  it("skips a lazy route's options and a route API (createLazyFileRoute, getRouteApi)", () => {
    for (const factory of ["createLazyFileRoute", "createLazyRoute"]) {
      expect(
        analyze(`
          import { ${factory} } from "@tanstack/react-router";
          import common from "#locales/common";
          export const Route = ${factory}("/a")({ pendingComponent: () => common });
        `),
      ).toBeUndefined();
    }
    expect(
      analyze(`
        import { getRouteApi } from "@tanstack/react-router";
        export const Route = getRouteApi("/a");
      `),
    ).toBeUndefined();
  });

  it("counts a split loader's import() (TanStack's code splitting of the loader)", () => {
    const route = analyze(`
      import { createFileRoute, lazyFn, lazyRouteComponent } from "@tanstack/react-router";
      const $$splitLoaderImporter = () => import("./route.tsx?tsr-split=loader");
      const $$splitComponentImporter = () => import("./route.tsx?tsr-split=component");
      export const Route = createFileRoute("/a")({
        loader: lazyFn($$splitLoaderImporter, "loader"),
        component: lazyRouteComponent($$splitComponentImporter, "component"),
      });
    `);
    expect(route?.specifiers).toContain("./route.tsx?tsr-split=loader");
    expect(route?.specifiers).not.toContain("./route.tsx?tsr-split=component");
  });

  it("takes the root route, an exported alias and a prebundled dev import", () => {
    const route = analyze(`
      import { createRootRouteWithContext } from "/node_modules/.vite/deps/@tanstack_react-router.js";
      import common from "#locales/common";
      const R = createRootRouteWithContext()({ head: () => common });
      export { R as Route };
    `);
    expect(route).toMatchObject({ kind: "tanstack", route: "R" });
    expect(route?.specifiers).toContain("#locales/common");
  });

  it("follows the whole module when the options are no object literal", () => {
    expect(
      analyze(`
        import { createFileRoute } from "@tanstack/react-router";
        import { options } from "./options";
        export const Route = createFileRoute("/a")(options);
      `),
    ).toEqual({ kind: "tanstack", route: "Route", specifiers: undefined });
  });

  it("counts a module imported for its side effects", () => {
    expect(
      analyze(`
        import "./setup";
        import { createFileRoute } from "@tanstack/react-router";
        export const Route = createFileRoute("/a")({});
      `)?.specifiers,
    ).toEqual(["./setup"]);
  });

  it("is no route without a Route export, or without TanStack", () => {
    expect(
      analyze(`import { createFileRoute } from "@tanstack/react-router"; const Route = 1;`),
    ).toBeUndefined();
    expect(analyze(`import { x } from "./x"; export const Route = x;`)).toBeUndefined();
    expect(analyze("export const Route = (")).toBeUndefined();
  });
});

/** A React Router route module with every handler. */
const MODULE = `
  import { Link } from "react-router";
  import orders from "#locales/orders";
  import page from "#locales/page";
  import { load } from "./api";
  export async function loader({ params }) { return load(params, orders); }
  export const clientLoader = async ({ serverLoader }) => serverLoader();
  export function action() { return null; }
  export const clientAction = (a, b) => a;
  export function meta() { return [{ title: page }]; }
  export default function Orders() { return Link; }
`;

/** The exports wrapped in a server or a browser bundle of {@link MODULE}. */
const names = (server: boolean) =>
  analyze(MODULE, { reactRouterRoute: undefined, server })?.wrap?.map((entry) => entry.name);

describe("analyzeRoute: React Router route modules", () => {
  it("follows the loaders, the actions and meta, and wraps each loader and action", () => {
    const route = analyze(MODULE);
    expect(route?.kind).toBe("react-router");
    expect(route?.specifiers).toEqual(
      expect.arrayContaining(["#locales/orders", "#locales/page", "./api"]),
    );
    expect(route?.specifiers).not.toContain("react-router");
    expect(route?.wrap?.map((entry) => entry.name)).toEqual([
      "loader",
      "clientLoader",
      "action",
      "clientAction",
    ]);
  });

  it("wraps only the server's in a server bundle and only the browser's in a browser bundle", () => {
    expect(names(true)).toEqual(["loader", "action"]);
    expect(names(false)).toEqual(["clientLoader", "clientAction"]);
  });

  it("wraps only route modules: those React Router lists, else a module of it with a default export", () => {
    const plain = "export async function loader() { return 1; }";
    expect(analyze(plain)).toBeUndefined();
    // A helper of React Router's that exports a loader is no route module.
    expect(analyze(`import { data } from "react-router"; ${plain}`)).toBeUndefined();
    expect(
      analyze(plain, { reactRouterRoute: true, server: true })?.wrap?.map((entry) => entry.name),
    ).toEqual(["loader"]);
    expect(analyze(MODULE, { reactRouterRoute: false, server: true })).toBeUndefined();
  });

  it("wraps a handler exported by name, and leaves a re-export from another module", () => {
    const route = analyze(
      `
        import orders from "#locales/orders";
        const load = () => orders;
        export { load as clientLoader };
        export { action } from "./actions.server";
      `,
      { reactRouterRoute: true, server: false },
    );
    expect(route?.wrap).toEqual([
      expect.objectContaining({ name: "clientLoader", local: "load", specifier: true }),
    ]);
    expect(route?.specifiers).toEqual(["#locales/orders"]);
  });

  it("follows a module with meta alone (its reads start in the browser as it evaluates)", () => {
    const route = analyze(
      `import page from "#locales/page"; export const meta = () => [{ title: page }];`,
      { reactRouterRoute: true, server: false },
    );
    expect(route).toMatchObject({ kind: "react-router", wrap: [], specifiers: ["#locales/page"] });
  });

  it("leaves a declaration of several bindings as it is", () => {
    expect(
      analyze(`export const loader = 1, other = 2;`, { reactRouterRoute: true, server: true }),
    ).toBeUndefined();
  });

  it("reads the route modules React Router's plugin lists from Vite's config", () => {
    const config = {
      __reactRouterPluginContext: {
        reactRouterConfig: {
          appDirectory: "/app",
          routes: { root: { file: "root.tsx" }, orders: { file: "routes/orders.tsx" } },
        },
      },
    };
    // As Vite's module ids name them: absolute, with forward slashes (`D:/app/...` on Windows).
    const app = path.resolve("/app").replaceAll("\\", "/");
    expect(reactRouterRouteFiles(config)).toEqual(
      new Set([`${app}/root.tsx`, `${app}/routes/orders.tsx`]),
    );
    expect(reactRouterRouteFiles({})).toBeUndefined();
  });
});
