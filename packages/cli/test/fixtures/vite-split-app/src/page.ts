/** Loads one namespace module directly, as a lazy route could. */
export const load = (): Promise<unknown> => import("./locales/common/en");
