import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { readWordsWith, wordsFromDirectory } from "@typedintl/core/namespace";

// The server of the Nitro build (`vite.nitro.config.ts`): it reads the words files from the client
// build Nitro wrote into `.output/public` (from the working directory the server starts in).
readWordsWith(wordsFromDirectory(".output/public"));

export default createServerEntry({ fetch: (request) => handler.fetch(request) });
