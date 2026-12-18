import { defineConfig } from "vitest/config";
// The built plugin, as an app installs it (`@typedintl/cli/vite`).
import { typedintl } from "../../../../../dist/vite.js";

export default defineConfig({
  plugins: [typedintl()],
  test: { include: ["test/**/*.spec.ts"] },
});
