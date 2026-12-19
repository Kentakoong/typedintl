import { defineConfig } from "vitest/config";
// The built plugin, as an app installs it (`@typedintl/cli/vite`).
import { typedintl } from "../../../dist/vite.js";

// The tests under test/ run in the environment the caller picks (node or jsdom).
export default defineConfig({
  plugins: [typedintl()],
  test: { include: ["test/**/*.spec.mjs"] },
});
