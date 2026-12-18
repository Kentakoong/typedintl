// Fixtures and helpers shared by the examples' browser tests. They assert what a visitor sees, what
// the console says and which scripts load, never file names: they hold for any catalog layout.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Page, test as base, expect } from "@playwright/test";

export { expect };

/** A script the page loaded, and its source. */
export interface Script {
  readonly url: string;
  readonly body: string;
}

/** Console warnings and errors, and uncaught page errors, of a test's page. */
export interface ConsoleWatch {
  readonly messages: readonly string[];
  /** Lets messages matching `pattern` through (a test that expects them). */
  allow(pattern: RegExp): void;
}

/** The scripts a test's page loaded. */
export interface ScriptLog {
  /** Every script loaded so far (or since `reset()`), with its source. */
  all(): Promise<readonly Script[]>;
  /** The scripts whose source holds `text`. */
  holding(text: string): Promise<readonly Script[]>;
  /** Forgets the scripts loaded so far. */
  reset(): void;
}

const SCRIPT_URL_RE = /\.(?:[cm]?js|[jt]sx?)(?:[?#]|$)/u;
/**
 * Messages no test cares about: a missing favicon, React's DevTools hint. `E2E_ALLOW_CONSOLE` (a
 * regular expression) lets more through while a known problem is being fixed.
 */
const ALWAYS_ALLOWED = [
  /Download the React DevTools/u,
  /favicon\.ico/u,
  ...(process.env["E2E_ALLOW_CONSOLE"] ? [new RegExp(process.env["E2E_ALLOW_CONSOLE"], "u")] : []),
];

export const test = base.extend<{ consoleWatch: ConsoleWatch; scripts: ScriptLog }>({
  // Every test fails on a console warning or error it did not expect: a hydration mismatch, a
  // namespace read before it loaded, a failed words chunk.
  consoleWatch: [
    async ({ page }, use) => {
      const messages: string[] = [];
      const allowed = [...ALWAYS_ALLOWED];
      page.on("console", (message) => {
        if (!["error", "warning", "assert"].includes(message.type())) return;
        messages.push(`${message.type()}: ${message.text()} (${message.location().url})`);
      });
      page.on("pageerror", (error) => messages.push(`pageerror: ${error.message}`));
      await use({
        messages,
        allow: (pattern) => {
          allowed.push(pattern);
        },
      });
      const unexpected = messages.filter((text) => !allowed.some((pattern) => pattern.test(text)));
      expect(unexpected, "console warnings and errors").toEqual([]);
    },
    { auto: true },
  ],
  scripts: async ({ page }, use) => {
    let loaded: Promise<Script>[] = [];
    page.on("response", (response) => {
      const request = response.request();
      const type = request.resourceType();
      const contentType = response.headers()["content-type"] ?? "";
      const isScript =
        type === "script" ||
        contentType.includes("javascript") ||
        (type !== "document" && type !== "fetch" && SCRIPT_URL_RE.test(request.url()));
      if (!isScript || response.status() >= 300) return;
      loaded.push(
        response.text().then(
          (body) => ({ url: request.url(), body }),
          () => ({ url: request.url(), body: "" }),
        ),
      );
    });
    const all = () => Promise.all(loaded);
    await use({
      all,
      holding: async (text) => (await all()).filter((script) => script.body.includes(text)),
      reset: () => {
        loaded = [];
      },
    });
  },
});

/**
 * Waits until React has hydrated (or rendered) the page: its first heading carries React's fiber.
 * A click before that is lost, and an edit before that makes the server's HTML stale.
 */
export async function hydrated(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => {
    const heading = document.querySelector("h1");
    return heading !== null && Object.keys(heading).some((key) => key.startsWith("__reactFiber"));
  });
}

/** The mode the test runs against: its Playwright project (`dev`, `build`, ...). */
export const modeOf = (info: { project: { name: string } }): string => info.project.name;

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  ".next",
  ".next-webpack",
  ".output",
  ".tanstack",
  "test-results",
  "e2e",
]);

function* filesBelow(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesBelow(full);
    else if (/\.[jt]sx?$/u.test(entry.name)) yield full;
  }
}

/** The one source file below `dirs` that holds `text` (a language file, found by its words). */
export function sourceHolding(text: string, dirs: readonly string[] = ["src"]): string {
  const found = dirs.flatMap((dir) =>
    [...filesBelow(path.resolve(dir))].filter((file) => readFileSync(file, "utf8").includes(text)),
  );
  if (found.length !== 1) {
    throw new Error(`expected one file holding ${JSON.stringify(text)}, found ${found.length}`);
  }
  return found[0] ?? "";
}

/** Replaces `from` with `to` in `file`; the result puts the file back. */
export function editFile(file: string, from: string, to: string): () => void {
  const before = readFileSync(file, "utf8");
  if (!before.includes(from)) throw new Error(`${file} does not hold ${JSON.stringify(from)}`);
  writeFileSync(file, before.replace(from, to));
  return () => writeFileSync(file, before);
}

/**
 * Edits a language file while the page is open and checks that the page shows the new words
 * without a reload (hot module replacement), then puts the file back.
 */
export async function expectHotUpdate(
  page: Page,
  edit: { readonly file: string; readonly from: string; readonly to: string },
): Promise<void> {
  await hydrated(page);
  await page.evaluate(() => {
    Reflect.set(globalThis, "__e2eNoReload", true);
  });
  const restore = editFile(edit.file, edit.from, edit.to);
  try {
    await expect(page.getByText(edit.to, { exact: false }).first()).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(globalThis, "__e2eNoReload"))).toBe(true);
  } finally {
    restore();
  }
  await expect(page.getByText(edit.from, { exact: false }).first()).toBeVisible();
}

/** What {@link watchWaterfall} saw. */
export interface WaterfallResult {
  /** The route's code chunk was requested. */
  readonly routeRequested: boolean;
  /** The route's words were requested. */
  readonly wordsRequested: boolean;
  /** The words were requested before the route's code arrived (in parallel, not after it). */
  readonly wordsBeforeRouteCode: boolean;
}

/**
 * Holds back the route's code chunk (the first script whose source `isRoute` matches) for up to
 * `holdMs`, and records whether the route's words (`isWords`) were requested meanwhile. Words that
 * load only once the route's code ran (a waterfall) are requested after it is released.
 */
export async function watchWaterfall(
  page: Page,
  matchers: {
    readonly isRoute: (body: string) => boolean;
    readonly isWords: (body: string) => boolean;
  },
  holdMs = 3000,
): Promise<() => WaterfallResult> {
  let routeRequested = false;
  let released = false;
  let wordsRequested = false;
  let wordsBeforeRouteCode = false;
  let wake: (() => void) | undefined;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      ["document", "fetch", "xhr", "websocket", "image", "stylesheet", "font"].includes(
        request.resourceType(),
      )
    ) {
      return route.fallback();
    }
    const requestedAt = released;
    const response = await route.fetch();
    const body = await response.text();
    if (matchers.isWords(body)) {
      wordsRequested = true;
      if (!requestedAt && routeRequested) wordsBeforeRouteCode = true;
      wake?.();
    } else if (!routeRequested && matchers.isRoute(body)) {
      routeRequested = true;
      // Words already requested before the route's code: parallel too.
      if (wordsRequested) wordsBeforeRouteCode = true;
      else {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, holdMs);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      released = true;
    }
    await route.fulfill({ response, body });
  });
  return () => ({ routeRequested, wordsRequested, wordsBeforeRouteCode });
}
