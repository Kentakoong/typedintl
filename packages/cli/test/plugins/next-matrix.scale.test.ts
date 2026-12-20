import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { type Browser, chromium } from "@playwright/test";
import { afterEach, describe, expect, it } from "vitest";
import { coreDist, linkPackage, fixtureCopy } from "../helpers/namespace-build.js";

// `next build` and `next dev` of an App Router app, with webpack and with Turbopack, through the
// built `withTypedintl` (`pnpm build` first). The app (next-ns-workspace/apps/web) imports its own
// namespaces through its package.json `imports` (`#locales/home`) and a workspace package's
// through that package's `exports` (`@fixture/kit/locales/forms`), whose own code imports it
// through the package's `imports`. A Server Component renders all three in the URL's locale; a
// Client Component (`useTranslations`) renders its own namespace on the server and in the browser.
// Each run asserts the handles (id and a loader per locale) and the words of two locales, and that
// the route's payload carries the Client Component's words.

const require = createRequire(import.meta.url);
const cliDist = path.join(import.meta.dirname, "../../dist/next.js");
/** Next.js 16, the version the workspace installs (no Next.js 15 is installed). */
const nextBin = ((): string | undefined => {
  try {
    return require.resolve("next/dist/bin/next");
  } catch {
    return undefined;
  }
})();
const built = existsSync(coreDist) && existsSync(cliDist) && nextBin !== undefined;
const BUNDLERS = ["webpack", "turbopack"] as const;
const TIMEOUT = 600_000;
/** The test run's environment, without its `NODE_ENV=test` (Next.js sets its own). */
const env = Object.fromEntries(
  Object.entries({ ...process.env, NEXT_TELEMETRY_DISABLED: "1" }).filter(
    ([name]) => name !== "NODE_ENV",
  ),
);

/** The words each locale's page renders. */
const PAGES = {
  de: {
    home: "Registrieren",
    forms: "E-Mail-Adresse",
    field: "Gib deine E-Mail-Adresse ein",
    cart: "Dein Warenkorb ist leer",
    bundledServer: "Etwas ist kaputt",
    bundled: "Etwas ist kaputt | Something broke | Versuche es noch einmal, Ada",
  },
  en: {
    home: "Sign up",
    forms: "Email address",
    field: "Enter your email",
    cart: "Your cart is empty",
    bundledServer: "Something broke",
    bundled: "Etwas ist kaputt | Something broke | Try again, Ada",
  },
};
const HANDLES = "apps/web:home de,en | packages/kit:forms de,en";
/** Text only the development param check holds (its warning). */
const PARAM_CHECK = "The types cannot check values";

/** Chromium, or undefined where Playwright's browser is not installed (CI installs it). */
async function launchBrowser(): Promise<Browser | undefined> {
  try {
    return await chromium.launch();
  } catch (error) {
    if (process.env["CI"] !== undefined) throw error;
    return undefined;
  }
}
const CART_HANDLE = "apps/web:cart de,en";

/** A copy of the fixture whose app links the copy's kit package. */
function appCopy(): string {
  const top = fixtureCopy("next-ns-workspace");
  const web = path.join(top, "apps/web");
  linkPackage(web, "@fixture/kit", path.join(top, "packages/kit"));
  return web;
}

/** Edits a file of `root`. */
function edit(root: string, file: string, from: string, to: string): void {
  const code = readFileSync(path.join(root, file), "utf8");
  if (!code.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(path.join(root, file), code.replace(from, to));
}

/**
 * The app with ICU messages (so they are precompiled), and main-language files that read another
 * module's value inline: strings the build cannot see.
 */
function icuCopy(): string {
  const web = appCopy();
  edit(web, "src/i18n.js", '"@typedintl/core"', '"@typedintl/core/syntax/icu"');
  for (const root of [web, path.join(web, "../../packages/kit")]) {
    edit(root, "typedintl.config.ts", "defineConfig({", 'defineConfig({\n  syntax: "icu",');
  }
  writeFileSync(
    path.join(web, "src/copy.ts"),
    `export const BROKE = "${PAGES.en.bundledServer}";\nexport const EMPTY = "${PAGES.en.cart}";\n`,
  );
  for (const [file, name] of [
    ["src/locales/en/fatal.ts", "BROKE"],
    ["src/locales/en/cart.ts", "EMPTY"],
  ] as const) {
    const words = name === "BROKE" ? PAGES.en.bundledServer : PAGES.en.cart;
    edit(web, file, `"${words}"`, name);
    edit(web, file, "import ", `import { ${name} } from "../../copy";\nimport `);
  }
  return web;
}

/** The text of the element with `id` in a page's HTML (streamed Suspense content included). */
function textOf(html: string, id: string): string | undefined {
  return new RegExp(String.raw`id="${id}">([^<]*)<`, "u").exec(html)?.[1];
}

/** A rendered page's words and handles, one locale. */
function expectPage(html: string, locale: keyof typeof PAGES): void {
  const words = PAGES[locale];
  expect({
    home: textOf(html, "home"),
    forms: textOf(html, "forms"),
    field: textOf(html, "field"),
    cart: textOf(html, "cart"),
    bundledServer: textOf(html, "bundled-server"),
    bundled: textOf(html, "bundled"),
    handles: textOf(html, "handles"),
    cartHandle: textOf(html, "cart-handle"),
  }).toEqual({ ...words, handles: HANDLES, cartHandle: CART_HANDLE });
}

/**
 * A route's React Server Components payload carries the words of its Client Components'
 * namespaces in the route's locale, so the browser renders them with no request of its own (and
 * none that starts during render, after the route's code).
 */
function expectRouteWords(payload: string, locale: keyof typeof PAGES): void {
  expect(payload).toContain('"NamespaceWords"');
  expect(payload).toContain(`"locale":"${locale}","words":{"apps/web:cart"`);
  expect(payload).toContain(PAGES[locale].cart);
}

/** Every file under `dir`, relative, with `/` separators. */
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).map((file) => file.replaceAll("\\", "/"));

/** Runs `next build` in `web`. */
function nextBuild(web: string, bundler: (typeof BUNDLERS)[number]): void {
  const result = spawnSync(
    process.execPath,
    [nextBin ?? "", "build", bundler === "webpack" ? "--webpack" : "--turbopack"],
    { cwd: web, env, encoding: "utf8", timeout: TIMEOUT },
  );
  if (result.status !== 0)
    throw new Error(`next build failed:\n${result.stdout}\n${result.stderr}`);
}

describe.skipIf(!built).each(BUNDLERS)("next build (%s)", (bundler) => {
  it.each([
    ["reads another module's words", "root:"],
    ["keeps the parser in an excluded module", 'exclude: ["src/i18n.js"], root:'],
  ])(
    "ICU messages: %s",
    (_name, options) => {
      const web = icuCopy();
      edit(web, "next.config.mjs", "root:", options);
      nextBuild(web, bundler);
      const app = path.join(web, ".next/server/app");
      expect(filesUnder(app)).toEqual(expect.arrayContaining(["de.html", "en.html"]));
      for (const locale of ["de", "en"] as const) {
        expectPage(readFileSync(path.join(app, `${locale}.html`), "utf8"), locale);
      }
    },
    TIMEOUT,
  );

  it(
    "prerenders each locale's page with its words, and the browser loads them per locale",
    () => {
      const web = appCopy();
      nextBuild(web, bundler);
      const app = path.join(web, ".next/server/app");
      for (const locale of ["de", "en"] as const) {
        expectPage(readFileSync(path.join(app, `${locale}.html`), "utf8"), locale);
        expectRouteWords(readFileSync(path.join(app, `${locale}.rsc`), "utf8"), locale);
      }
      // The browser's copy of the cart namespace: its definition in one chunk, and each locale's
      // words in another chunk that the definition loads.
      const staticDir = path.join(web, ".next/static");
      const chunks = filesUnder(staticDir)
        .filter((file) => file.endsWith(".js"))
        .map((file) => ({ file, code: readFileSync(path.join(staticDir, file), "utf8") }));
      const defining = chunks.filter(({ code }) => code.includes('"apps/web:cart"'));
      expect(defining.length).toBeGreaterThan(0);
      // No development param check reaches the browser.
      expect(
        chunks.filter(({ code }) => code.includes(PARAM_CHECK)).map(({ file }) => file),
      ).toEqual([]);
      const words = chunks.filter(({ code }) => code.includes(PAGES.de.cart));
      expect(words).toHaveLength(1);
      expect(defining.map(({ file }) => file)).not.toContain(words[0]?.file);
      // The bundled namespace: every language's words in one chunk, the component's, and not in
      // the route's payload.
      const bundled = chunks.filter(({ code }) => code.includes(PAGES.de.bundledServer));
      expect(bundled).toHaveLength(1);
      expect(bundled[0]?.code).toContain(PAGES.en.bundledServer);
      expect(bundled[0]?.code).toContain("apps/web:fatal");
      for (const locale of ["de", "en"] as const) {
        const payload = readFileSync(path.join(app, `${locale}.rsc`), "utf8");
        expect(routeWordIds(payload)).toEqual(["apps/web:cart"]);
      }
    },
    TIMEOUT,
  );
});

/** A free TCP port on this machine. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

const running: ChildProcess[] = [];

afterEach(async () => {
  await Promise.all(
    running.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          child.once("exit", () => {
            resolve();
          });
          child.kill("SIGTERM");
        }),
    ),
  );
}, 60_000);

/** What `next dev` printed so far, by its URL (for a failure's message). */
const devOutput = new Map<string, () => string>();

/** Starts `next dev` and resolves with its URL once it is ready. */
async function startDev(web: string, bundler: (typeof BUNDLERS)[number]): Promise<string> {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [nextBin ?? "", "dev", bundler === "webpack" ? "--webpack" : "--turbopack", "-p", String(port)],
    { cwd: web, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  running.push(child);
  let output = "";
  await new Promise<void>((resolve, reject) => {
    const onData = (chunk: Buffer): void => {
      output += chunk.toString("utf8");
      if (/\bReady in\b/u.test(output)) resolve();
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => {
      reject(new Error(`next dev exited (${String(code)}):\n${output}`));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  devOutput.set(url, () => output);
  return url;
}

describe.skipIf(!built).each(BUNDLERS)("next dev (%s)", (bundler) => {
  it(
    "serves each locale's page with its words",
    async () => {
      const url = await startDev(appCopy(), bundler);
      // The default locale first: its words must not be the namespace module it also is.
      for (const locale of ["en", "de", "en"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- One page after the other, as a browser asks.
        const response = await fetch(`${url}/${locale}`);
        // oxlint-disable-next-line no-await-in-loop -- The page's body, before the next one.
        const html = await response.text();
        expect({ locale, status: response.status }).toEqual({ locale, status: 200 });
        expectPage(html, locale);
        // What a client navigation to the page fetches.
        // oxlint-disable-next-line no-await-in-loop -- After the page, as a navigation follows it.
        const payload = await fetch(`${url}/${locale}`, { headers: { RSC: "1" } });
        // oxlint-disable-next-line no-await-in-loop -- The payload's body, before the next page.
        expectRouteWords(await payload.text(), locale);
      }
    },
    TIMEOUT,
  );

  it(
    "serves ICU language files that read another module's words",
    async () => {
      const url = await startDev(icuCopy(), bundler);
      for (const locale of ["en", "de"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- One page after the other.
        const response = await fetch(`${url}/${locale}`);
        expect(response.status).toBe(200);
        // oxlint-disable-next-line no-await-in-loop -- The page's body, before the next one.
        expectPage(await response.text(), locale);
      }
    },
    TIMEOUT,
  );

  it(
    "checks params in the browser: a Client Component's bad param warns there",
    async (context) => {
      const web = appCopy();
      // A param from outside the program (an API, storage): the types cannot vouch for it.
      edit(
        web,
        "src/components/cart.jsx",
        'broken("retry", { name: "Ada" })',
        'broken("retry", { name: JSON.parse(\'{"first":"Ada"}\') })',
      );
      const browser = await launchBrowser();
      if (browser === undefined) {
        context.skip();
        return;
      }
      try {
        const url = await startDev(web, bundler);
        const page = await browser.newPage();
        const messages: string[] = [];
        page.on("console", (message) => {
          messages.push(`${message.type()}: ${message.text()}`);
        });
        // `localhost`, not 127.0.0.1: `next dev` refuses its HMR socket to another origin, and the
        // page then never hydrates.
        await page.goto(`${url.replace("127.0.0.1", "localhost")}/en`);
        const warned = (): string | undefined =>
          messages.find((text) => text.startsWith("warning:") && text.includes('"name" needs'));
        try {
          await expect
            .poll(warned, { timeout: 120_000 })
            .toContain('t("apps/web:fatal.retry") in "en"');
        } catch (error) {
          throw new Error(`the browser logged:\n${messages.join("\n").slice(0, 4000)}`, {
            cause: error,
          });
        }
      } finally {
        await browser.close();
      }
    },
    TIMEOUT,
  );

  it(
    "renders an edited language of a bundled namespace, on the server and in the component",
    async () => {
      const web = appCopy();
      const url = await startDev(web, bundler);
      const page = async (): Promise<string> => (await fetch(`${url}/de`)).text();
      expectPage(await page(), "de");
      const file = path.join(web, "src/locales/de/fatal.ts");
      writeFileSync(
        file,
        readFileSync(file, "utf8").replace(PAGES.de.bundledServer, "Alles kaputt"),
      );
      const shown = async () => {
        const html = await page();
        return [textOf(html, "bundled-server"), textOf(html, "bundled")];
      };
      await expect
        .poll(shown, { timeout: 120_000, interval: 1000 })
        .toEqual(["Alles kaputt", "Alles kaputt | Something broke | Versuche es noch einmal, Ada"]);
    },
    TIMEOUT,
  );

  it(
    "renders the words again when a module that a language file imports changes",
    async () => {
      const web = icuCopy();
      const url = await startDev(web, bundler);
      const page = async (): Promise<string> => (await fetch(`${url}/en`)).text();
      expectPage(await page(), "en");
      edit(web, "src/copy.ts", PAGES.en.bundledServer, "All broken");
      edit(web, "src/copy.ts", PAGES.en.cart, "Nothing in here");
      const shown = async () => {
        const html = await page();
        return ["bundled-server", "bundled", "cart"].map((id) => textOf(html, id));
      };
      await expect
        .poll(shown, { timeout: 60_000, interval: 1000 })
        .toEqual([
          "All broken",
          `${PAGES.de.bundledServer} | All broken | Try again, Ada`,
          "Nothing in here",
        ]);
    },
    TIMEOUT,
  );

  it(
    "sends a namespace a Client Component starts to import with the route, once the edit rebuilds",
    async () => {
      const web = appCopy();
      const url = await startDev(web, bundler);
      const payloadOf = async (): Promise<string> =>
        (await fetch(`${url}/de`, { headers: { RSC: "1" } })).text();
      const before = await payloadOf();
      expectRouteWords(before, "de");
      expect(routeWordIds(before)).toEqual(["apps/web:cart"]);
      // The page module itself does not change: only a Client Component it reaches. The words the
      // route sends follow because the loader made that component a dependency of the page.
      const file = path.join(web, "src/components/cart.jsx");
      writeFileSync(
        file,
        readFileSync(file, "utf8")
          .replace(
            'import cart from "#locales/cart";',
            'import cart from "#locales/cart";\nimport home from "#locales/home";',
          )
          .replace(
            '<p id="cart">{t("empty")}</p>',
            '<p id="cart">{t("empty")}</p>\n      <p id="cart-home">{useTranslations(home)("title")}</p>',
          ),
      );
      try {
        await expect
          .poll(async () => routeWordIds(await payloadOf()), { timeout: 120_000, interval: 1000 })
          .toEqual(["apps/web:cart", "apps/web:home"]);
      } catch (error) {
        throw new Error(`next dev printed:\n${devOutput.get(url)?.() ?? ""}`, { cause: error });
      }
    },
    TIMEOUT,
  );
});

/** The namespace ids whose words a route's payload carries (`NamespaceWords`), sorted. */
function routeWordIds(payload: string): string[] {
  const ids = new Set<string>();
  for (const match of payload.matchAll(/"words":\{((?:"[^"]+":\{[^]*?\}\}?,?)+)/gu)) {
    for (const id of (match[1] ?? "").matchAll(/"([a-z/-]+:[a-z/-]+)":\{/gu)) ids.add(id[1] ?? "");
  }
  return [...ids].toSorted();
}
