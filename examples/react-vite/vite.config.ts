import { typedintl } from "@typedintl/cli/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// typedintl() precompiles each catalog's ICU messages and swaps the parser out of the bundle.
export default defineConfig({ plugins: [typedintl(), react()] });
