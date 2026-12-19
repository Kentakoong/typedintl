// The server's entry: the app, and the preload links a cold server sends for a page's chunks.
import { namespacePreloadLinks } from "@typedintl/core/namespace/chunks";
import { imports } from "./app.mjs";

globalThis.bundledImports = imports;
globalThis.bundledLinks = namespacePreloadLinks;
