/** Shared by both routes: an app's own `manualChunks` may name its chunk. */
export const join = (...parts: readonly string[]): string => parts.join(" | ");
