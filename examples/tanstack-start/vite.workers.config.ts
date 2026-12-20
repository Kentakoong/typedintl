import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The same app built for Cloudflare Workers (`pnpm test:workers`), as `vite.config.ts` with the
// Cloudflare plugin. `typedintl()` takes no option: a Workers build whose config (wrangler.jsonc)
// names an assets binding reads its words from that binding, so the Worker's script holds none,
// and its entry (`src/worker.ts`) has no line for them.
export default defineConfig({
  base: process.env["WORKERS_BASE"] ?? "/",
  environments: {
    client: { build: { outDir: "dist-workers/client" } },
    ssr: { build: { outDir: "dist-workers/server" } },
  },
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" }, configPath: "wrangler.jsonc" }),
    typedintl(),
    tanstackStart({ server: { entry: "worker.ts" } }),
    react(),
  ],
});
