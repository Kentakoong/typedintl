import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 3000 },
  // `typedintl()` writes each namespace's words into files the browser fetches, and tells the
  // server build which ones, for the preload hints in `$locale/route.tsx`. With
  // `serverWords: "client"` the server's code holds no words either: it reads the same files (see
  // `src/server.ts`). It also precompiles the ICU messages, so the bundles ship no parser.
  // `tanstackStart()` must come before `react()`.
  plugins: [typedintl({ serverWords: "client" }), tanstackStart(), react()],
});
