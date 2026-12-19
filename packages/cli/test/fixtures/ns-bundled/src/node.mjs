// The app under plain Node.js: prints what it shows in each locale asked for.
import { show } from "./app.mjs";

/** @type {Record<string, unknown>} */
const shown = {};
for (const locale of process.argv.slice(2)) {
  // oxlint-disable-next-line no-await-in-loop -- One locale after the other, on one instance.
  shown[locale] = await show(locale);
}
console.log(JSON.stringify(shown));
