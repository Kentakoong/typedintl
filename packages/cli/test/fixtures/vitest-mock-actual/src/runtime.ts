import type * as Dependency from "magic-string";
import editor from "#locales/editor";

export const namespace = editor;

/** Each module the app loads lazily, as an app's code-split runtime does. */
export const loaders = {
  "magic-string": (): Promise<typeof Dependency & { readonly wrapped?: true }> =>
    import("magic-string"),
  "../vendor/clock.mjs": (): Promise<{ readonly now: () => number; readonly wrapped?: true }> =>
    import("../vendor/clock.mjs"),
  "../libs/kit/index.mjs": (): Promise<{ readonly kit: () => number; readonly wrapped?: true }> =>
    import("../libs/kit/index.mjs"),
};
