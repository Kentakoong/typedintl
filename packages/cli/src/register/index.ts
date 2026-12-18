import module from "node:module";
import { escapeControls } from "../terminal-text.js";
import { createNamespaceHooks } from "./hooks.js";

/**
 * `node --import @typedintl/cli/register app.js`: registers the module hooks that turn each import
 * of a namespace module (a default-locale catalog module that default-exports
 * `defineMessages(...)`) into the namespace's handle, with a loader per locale, as the Vite plugin
 * does in a bundle. The project is the working directory (the folder holding
 * `typedintl.config.ts`), or `TYPEDINTL_ROOT`. Needs `module.registerHooks` (Node.js 22.15+).
 */

const root = process.env["TYPEDINTL_ROOT"] ?? process.cwd();
const registerHooks: unknown = Reflect.get(module, "registerHooks");

if (typeof registerHooks !== "function") {
  throw new TypeError(
    `[typedintl] @typedintl/cli/register needs module.registerHooks (Node.js 22.15 or later); this is ${process.version}`,
  );
}

try {
  Reflect.apply(registerHooks, module, [await createNamespaceHooks(root)]);
} catch (error) {
  // No config, or catalogs that do not list: every import resolves as it is.
  const message = error instanceof Error ? error.message : String(error);
  console.warn(escapeControls(`[typedintl] Namespaces are off: ${message}`));
}
