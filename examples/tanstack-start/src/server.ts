import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { readWordsWith, wordsFromDirectory } from "@typedintl/core/namespace";

// The built server holds no words (`serverWords: "client"` in vite.config.ts): when a request
// needs a namespace it reads the words file the browser would fetch, once, from the client build
// next to it (`dist/client`, beside `dist/server/server.js`). A Cloudflare Worker needs no such
// line: its build reads the files from its `ASSETS` binding. `vite dev` loads the language files.
readWordsWith(wordsFromDirectory(new URL("../client/", import.meta.url)));

export default createServerEntry({ fetch: (request) => handler.fetch(request) });
