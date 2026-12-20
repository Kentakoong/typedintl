// Lets the providers read `process.env.NODE_ENV` with dot access, the only form bundlers
// (Next.js, Vite, esbuild) statically replace for dead-code elimination of dev warnings.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly NODE_ENV?: string;
  }
}
