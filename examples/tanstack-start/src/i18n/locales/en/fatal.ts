import { defineMessages } from "@typedintl/core";

// Bundled: the error page below the router reads these without suspending. The server holds every
// language; the browser holds English and fetches the page's language with the app.
export default defineMessages(
  {
    title: "Something went wrong.",
    hint: "Reload the page to try again.",
  },
  { bundled: true },
);
