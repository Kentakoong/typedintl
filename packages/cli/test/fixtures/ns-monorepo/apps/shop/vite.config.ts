import { defineConfig } from "vite";

const vendor = { name: "vendor", test: /node_modules/ };

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            vendor,
            { name: "react", test: /react-dom/ },
            // Every catalog of a locale in one chunk.
            { name: "words", test: /\/locales\// },
          ],
        },
      },
    },
  },
  worker: { format: "es" },
  // Kept: unrelated to chunking.
  define: { vendor: JSON.stringify(vendor.name) },
});
