/** `version` from packages/cli/package.json, injected by tsdown / vitest `define`. */
// oxlint-disable-next-line no-underscore-dangle -- build-time `define` constant
declare const __TYPEDINTL_CLI_VERSION__: string;

/** Generated-code runtimes kept as real source files, inlined as text (tsdown `loader`, vitest plugin). */
declare module "*.py" {
  const source: string;
  export default source;
}
declare module "*.go" {
  const source: string;
  export default source;
}
