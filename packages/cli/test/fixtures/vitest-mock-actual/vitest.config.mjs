import { defineConfig } from "vitest/config";
// The built plugin, as an app installs it (`@typedintl/cli/vite`).
import { typedintl } from "../../../dist/vite.js";

export default defineConfig({
  plugins: [typedintl()],
  test: {
    include: ["test/**/*.spec.ts"],
    // Vitest loads these with Node, untransformed, as it does a dependency in node_modules.
    server: { deps: { external: [/[\\/]vendor[\\/]/u] } },
    deps: { moduleDirectories: ["/node_modules/", "/libs/"] },
  },
});
