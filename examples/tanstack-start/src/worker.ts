import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

// The server of the Workers build (`vite.workers.config.ts`). Nothing about words: its build
// reads them from the Worker's `ASSETS` binding when a request needs them, once per isolate.
export default createServerEntry({ fetch: (request) => handler.fetch(request) });
