import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 3000 },
  // `typedintl()` tells the server build which client chunks hold each namespace, for the preload
  // hints in `__root.tsx`. It also precompiles the ICU messages, so the bundles ship no parser.
  // `tanstackStart()` must come before `react()`.
  plugins: [typedintl(), tanstackStart(), react()],
});
