/**
 * The light entry of the error contract (`@typedintl/core/errors/registry`): what a registry module
 * and the code that reads it synchronously need, without the error client, problem factory,
 * resolver or validator. `@typedintl/core/errors` re-exports all of it.
 */
export { defineErrors, type DefineErrorsOptions } from "./define.js";
export type {
  DefinedRegistry,
  MergedCodes,
  MergedContext,
  MergedEnums,
  MergedSurfaces,
  ValidateRegistry,
} from "./contract.js";
export {
  codeFromLegacyNumber,
  codeListField,
  type CodeListFieldName,
  type CodeListFieldValue,
  type LegacyNumberCode,
  type RegistryWithExtensions,
} from "./registry/code-list.js";
export {
  errorFacts,
  isKnownCode,
  type AnyErrorCodeExtensions,
  type AnyErrorFacts,
  type ErrorCodeExtensions,
  type ErrorFacts,
  type ErrorFactsOf,
} from "./registry/facts.js";
export { p, type OptionalParam, type Param } from "./registry/param.js";
export { validationCodes, type ValidationCodes } from "./registry/presets.js";
export { TRANSPORT_CODES, type TransportCodes } from "./registry/transport.js";
export type * from "./registry/types.js";
