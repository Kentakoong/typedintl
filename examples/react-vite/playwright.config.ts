import { exampleConfig } from "../e2e/config";

// `pnpm test`: the browser tests in e2e/, against `vite` (dev) and the built app (`vite preview`).
export default exampleConfig({
  dev: { command: (port) => `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort` },
  build: {
    command: (port) =>
      `pnpm exec vite build --logLevel warn && pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    timeout: 300_000,
  },
});
