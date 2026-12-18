// Shared Playwright setup of the examples: each example runs the same tests against its dev server
// and its built app (one Playwright project per mode), each server on a free port.
import { execFileSync } from "node:child_process";
import { type PlaywrightTestConfig, defineConfig, devices } from "@playwright/test";

/** How to start one mode's server on `port`. */
export interface ServerSpec {
  /** The shell command, run in the example's directory. */
  readonly command: (port: number) => string;
  /** The path Playwright waits for (a 2xx/3xx answer) before the tests start. */
  readonly ready?: string;
  /** Milliseconds the command may take to answer (a build included). */
  readonly timeout?: number;
  readonly env?: Readonly<Record<string, string>>;
  /** The host the tests address (default `127.0.0.1`). */
  readonly host?: string;
  /** Runs only when `E2E_MODES` names it (a mode whose server cannot run beside the others). */
  readonly optional?: boolean;
}

const FREE_PORT = `const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port));s.close()})`;

/**
 * A free port for `name`, the same in the runner and its workers: the runner picks it and keeps it
 * in the environment, which the workers inherit.
 */
function portFor(name: string): number {
  const key = `E2E_PORT_${name.toUpperCase().replaceAll(/[^A-Z0-9]/gu, "_")}`;
  process.env[key] ??= execFileSync(process.execPath, ["-e", FREE_PORT], { encoding: "utf8" });
  return Number(process.env[key]);
}

/**
 * One project and one server per mode. `E2E_MODES=dev` (a comma list) runs some modes only; the
 * servers of the others do not start.
 */
export function exampleConfig(servers: Readonly<Record<string, ServerSpec>>): PlaywrightTestConfig {
  const only = process.env["E2E_MODES"]
    ?.split(",")
    .map((mode) => mode.trim())
    .filter((mode) => mode !== "");
  const named = only !== undefined && only.length > 0 ? only : undefined;
  const modes = Object.entries(servers).filter(
    ([mode, spec]) => named?.includes(mode) ?? spec.optional !== true,
  );
  return defineConfig({
    testDir: "e2e",
    // The tests edit language files (HMR) and expect cold servers: one at a time.
    fullyParallel: false,
    workers: 1,
    // CI retries only a test whose failure was a dropped connection (the retry gate in fixtures.ts).
    retries: process.env["CI"] === undefined ? 0 : 2,
    forbidOnly: process.env["CI"] !== undefined,
    reporter: process.env["CI"] === undefined ? "list" : [["list"], ["github"]],
    timeout: 60_000,
    expect: { timeout: 15_000 },
    outputDir: "test-results",
    use: { ...devices["Desktop Chrome"], trace: "retain-on-failure" },
    projects: modes.map(([mode, spec]) => ({
      name: mode,
      use: { baseURL: `http://${spec.host ?? "127.0.0.1"}:${portFor(mode)}` },
    })),
    webServer: modes.map(([mode, spec]) => {
      const port = portFor(mode);
      return {
        command: spec.command(port),
        url: `http://${spec.host ?? "127.0.0.1"}:${port}${spec.ready ?? "/"}`,
        timeout: spec.timeout ?? 180_000,
        reuseExistingServer: false,
        stdout: "ignore",
        stderr: "pipe",
        env: { PORT: String(port), ...spec.env },
      };
    }),
  });
}
