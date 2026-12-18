import { exampleConfig } from "../e2e/config";

// `pnpm test`: the browser tests in e2e/, against `next dev` and the built app (`next start`),
// built with Turbopack, then again built with webpack (`E2E_MODES=build-webpack`: both builds write
// `.next`, so they cannot serve at once).
// Served on every interface and addressed as `localhost`: Next proxies the proxy's rewrites to
// `localhost`, and `next dev` refuses its HMR socket to another origin (`127.0.0.1`).
const start = (port: number) => `pnpm exec next start -p ${port}`;
const host = "localhost";

export default exampleConfig({
  dev: { command: (port) => `pnpm exec next dev -p ${port}`, ready: "/en", host },
  build: {
    command: (port) => `pnpm exec next build && ${start(port)}`,
    ready: "/en",
    host,
    timeout: 600_000,
  },
  "build-webpack": {
    command: (port) => `pnpm exec next build --webpack && ${start(port)}`,
    ready: "/en",
    host,
    timeout: 600_000,
    optional: true,
  },
});
