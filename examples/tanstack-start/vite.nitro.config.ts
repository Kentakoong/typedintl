import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

// The same app on Nitro's Node server (`pnpm test:nitro`). Nitro empties its output folder in its
// own `buildApp` step, before the client is built into it: the client's words files must still be
// there after the build (`serverWords: "client"` reads them, through `src/nitro-server.ts`).
export default defineConfig({
  plugins: [
    typedintl({ serverWords: "client" }),
    tanstackStart({ server: { entry: "nitro-server.ts" } }),
    react(),
    nitro({ preset: "node-middleware", output: { dir: ".output" }, serveStatic: true }),
  ],
});
