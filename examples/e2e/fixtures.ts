// Fixtures and helpers shared by the examples' browser tests. They assert what a visitor sees, what
// the console says and which scripts load, never file names: they hold for any catalog layout.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Page, type TestInfo, test as base, expect } from "@playwright/test";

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
/** A words file of a Vite build: the JSON a namespace's words are fetched from, counted as a script. */
const WORDS_FILE_RE = /\/typedintl-[A-Za-z-]+-[\da-f]{8}\.json(?:[?#]|$)/u;
/**
 * Messages no test cares about: a missing favicon, React's DevTools hint. `E2E_ALLOW_CONSOLE` (a
 * regular expression) lets more through while a known problem is being fixed.
 */
const ALWAYS_ALLOWED = [
  /Download the React DevTools/u,
  /favicon\.ico/u,
  ...(process.env["E2E_ALLOW_CONSOLE"] ? [new RegExp(process.env["E2E_ALLOW_CONSOLE"], "u")] : []),
];

/**
 * A dropped connection on the test machine, never the app's fault: the network changed under the
 * browser, or a socket was reset. A refused connection or an empty answer is not here: those can be
 * a server that crashed.
 */
const NETWORK_ERROR_RE = /net::ERR_NETWORK_CHANGED|net::ERR_CONNECTION_RESET|\bECONNRESET\b/u;
const CONSOLE_ASSERTION = "console warnings and errors";

/** A wait that ran out: what a page whose scripts never arrived ends with. */
const TIMEOUT_RE = /\b[Tt]imeout (?:of )?\d+ms exceeded/u;

/**
 * Whether a failed attempt's `errors` (and the console lines it did not expect) come from a
 * dropped connection alone: a connection error is among them, and every other error is a wait
 * that ran out (the page never loaded what the connection dropped). An assertion that failed, or
 * any console line other than a connection error, makes it a real failure.
 */
function droppedConnectionOnly(errors: readonly string[], unexpected: readonly string[]): boolean {
  let dropped = unexpected.some((line) => NETWORK_ERROR_RE.test(line));
  for (const message of errors) {
    if (message.includes(CONSOLE_ASSERTION)) {
      if (!unexpected.every((line) => NETWORK_ERROR_RE.test(line))) return false;
    } else if (NETWORK_ERROR_RE.test(message)) dropped = true;
    else if (!TIMEOUT_RE.test(message) || /\bexpect\(/u.test(message)) return false;
  }
  return dropped;
}

/** What a failed attempt left for the next one: whether every error it had was a dropped connection. */
interface AttemptRecord {
  readonly networkOnly: boolean;
  readonly errors: readonly string[];
}

const attemptFile = (info: TestInfo, retry: number): string =>
  path.join(info.project.outputDir, ".attempts", `${info.testId}-${retry}.json`);

function writeAttempt(info: TestInfo, record: AttemptRecord): void {
  const file = attemptFile(info, info.retry);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(record));
}

/** Unexpected console lines of the running test, kept for the retry gate. */
interface ConsoleNote {
  unexpected: readonly string[];
}

export const test = base.extend<{
  retryGate: ConsoleNote;
  consoleWatch: ConsoleWatch;
  scripts: ScriptLog;
}>({
  // CI retries a test (playwright.config's `retries`) only when every error of the failed attempt
  // was a dropped connection (NETWORK_ERROR_RE). Any other failure fails the retry at once with the
  // first attempt's errors, so the test is reported failed, never flaky: no assertion is loosened.
  retryGate: [
    async ({}, use, info) => {
      if (info.retry > 0) {
        const file = attemptFile(info, info.retry - 1);
        let record: AttemptRecord | undefined;
        try {
          record = JSON.parse(readFileSync(file, "utf8")) as AttemptRecord;
        } catch {
          record = undefined;
        }
        if (record?.networkOnly !== true) {
          const errors = record?.errors ?? ["(no record of the failed attempt)"];
          writeAttempt(info, { networkOnly: false, errors });
          throw new Error(
            `not retried: the first attempt failed with more than a dropped connection:\n${errors.join("\n")}`,
          );
        }
      }
      const note: ConsoleNote = { unexpected: [] };
      await use(note);
      if (info.status === info.expectedStatus) return;
      const errors = info.errors.map((error) => error.message ?? error.value ?? "");
      writeAttempt(info, { networkOnly: droppedConnectionOnly(errors, note.unexpected), errors });
    },
    { auto: true },
  ],
  // Every test fails on a console warning or error it did not expect: a hydration mismatch, a
  // namespace read before it loaded, a failed words chunk.
  consoleWatch: [
    async ({ page, retryGate }, use) => {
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
      retryGate.unexpected = unexpected;
      expect(unexpected, CONSOLE_ASSERTION).toEqual([]);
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
        WORDS_FILE_RE.test(request.url()) ||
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

/**
 * A file watcher (chokidar, under Vite) reports one change of a file per 50 ms and drops the rest:
 * an undo written sooner after the edit than that would never reach the server.
 */
const WATCHER_QUIET_MS = 200;

/** Replaces `from` with `to` in `file`; the result puts the file back, once the watcher can see it. */
export function editFile(file: string, from: string, to: string): () => Promise<void> {
  const before = readFileSync(file, "utf8");
  if (!before.includes(from)) throw new Error(`${file} does not hold ${JSON.stringify(from)}`);
  writeFileSync(file, before.replace(from, to));
  const edited = Date.now();
  return async () => {
    const wait = edited + WATCHER_QUIET_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    writeFileSync(file, before);
  };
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
    await restore();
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
      !WORDS_FILE_RE.test(request.url()) &&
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
