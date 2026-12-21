import { defineMessages } from "@typedintl/core";

// Bundled, and on every page (the footer): the browser's code holds English, and a page in
// another language carries its own words in its HTML, so no request is made for them.
export default defineMessages({ demo: "A demo store: nothing is charged." }, { bundled: true });
