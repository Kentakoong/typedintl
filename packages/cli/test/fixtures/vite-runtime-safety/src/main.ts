import { createIntl } from "@typedintl/core";
import { icuSyntax } from "@typedintl/core/syntax/icu";
import en from "./locales/en";
import fr from "./locales/fr";

// A miss, a fallback to the main language and a param an API sent as a string, rendered as an app
// would, with what the instance reported.
const warnings: string[] = [];
const { warn } = console;
console.warn = (message: unknown) => {
  warnings.push(String(message));
};
const reasons: string[] = [];
const intl = createIntl({
  defaultLocale: "en",
  locales: { en, fr },
  locale: "fr",
  syntax: icuSyntax,
  onMissing: (event) => {
    reasons.push(event.reason ?? (event.fallbackLocale === undefined ? "miss" : "fallback"));
  },
});
const t: unknown = intl.t;
const call = (key: string, params?: unknown): unknown =>
  typeof t === "function" ? Reflect.apply(t, undefined, [key, params]) : undefined;
const result = {
  missing: call("gone"),
  main: call("count", { n: 1 }),
  bad: call("count", { n: "two" }),
  warnings: warnings.length,
  reasons,
};
console.warn = warn;

declare global {
  /** What the app rendered and heard, for the test that runs it. */
  var runtimeSafety: typeof result | undefined;
}
globalThis.runtimeSafety = result;
