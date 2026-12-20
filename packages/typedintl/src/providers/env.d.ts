// Lets the providers read `process.env.NODE_ENV` with dot access, the only form bundlers
// (Next.js, Vite, esbuild) statically replace for dead-code elimination of dev warnings.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly NODE_ENV?: string;
  }
}

/**
 * `true` on a Vite dev server (the `@typedintl/cli/vite` plugin defines it), whose browser code
 * reads `process.env.NODE_ENV` (replaced) with no `process`. Undefined elsewhere: read with
 * `typeof` only.
 */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_DEV__: boolean | undefined;

/**
 * Deno's global, read with `typeof` only: its `process.env` throws without `--allow-env`, so the
 * development checks treat Deno as production.
 */
declare const Deno: unknown;
