import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// The built plugin, as an app installs it (`@typedintl/cli/vite`).
import { typedintl } from "../../../dist/vite.js";

/** @param {string} file - A stub's file name. */
const stub = (file) => fileURLToPath(new URL(`src/stub/${file}`, import.meta.url));

export default defineConfig({
  plugins: [typedintl()],
  resolve: {
    alias: {
      "@tanstack/react-router": stub("tanstack.ts"),
      "react-router": stub("react-router.ts"),
    },
  },
  test: { include: ["test/**/*.spec.ts"] },
});
