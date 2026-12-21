/**
 * Internal: the runtime that the CLI and the build plugins import. It is not public API and is
 * exempt from semver: names, signatures and behaviour change in any release. Apps do not import it.
 *
 * @packageDocumentation
 */
export { mergeConfigs, missingRequiredLocales } from "../config/merge.js";
export { readsLoaded, routeReads, withReads } from "../namespace/reads.js";
export { workerWordsFile } from "../namespace/words-files.js";
export { type WordsGroups, wordsGroups } from "../namespace/words-group.js";
export { isVendorKey } from "../errors/registry/canonical.js";
