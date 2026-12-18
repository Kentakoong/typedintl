import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: 3000 },
  // `typedintl()` precompiles the ICU messages (the browser ships no parser) and tells the server
  // build which client chunks hold each namespace, for the preload hints in `__root.tsx`.
  // `tanstackStart()` must come before `react()`.
  plugins: [typedintl(), tanstackStart(), react()],
});
