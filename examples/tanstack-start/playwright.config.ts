import { exampleConfig } from "../e2e/config";

// `pnpm test`: the browser tests in e2e/, against `vite dev` and the built app (`vite preview`).
export default exampleConfig({
  dev: {
    command: (port) => `pnpm exec vite dev --host 127.0.0.1 --port ${port} --strictPort`,
    ready: "/en",
  },
  build: {
    command: (port) =>
      `pnpm exec vite build --logLevel warn && pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    ready: "/en",
    timeout: 300_000,
  },
});
