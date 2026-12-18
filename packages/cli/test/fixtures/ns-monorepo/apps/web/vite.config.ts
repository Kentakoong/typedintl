import { defineConfig } from "vite";

export default defineConfig({
  build: {
    sourcemap: true,
    rollupOptions: {
      output: {
        // Every catalog in one chunk per locale.
        manualChunks(id) {
          if (id.includes("/locales/")) return "words";
          return undefined;
        },
      },
    },
  },
});
