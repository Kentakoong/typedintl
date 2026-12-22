export { graphqlAdapter } from "./adapters/graphql.js";
export { grpcWebAdapter } from "./adapters/grpc-web.js";
export {
  createRfc9457Adapter,
  rfc9457Adapter,
  type Rfc9457AdapterOptions,
} from "./adapters/rfc9457.js";
export { structuredCodeAdapter } from "./adapters/structured.js";
export { trpcZodAdapter } from "./adapters/trpc-zod.js";
export { bytes, currencyName, datetime, duration, list, money, plainDate } from "./formatters.js";
export { createErrorResolver } from "./resolver.js";
export type {
  CreateErrorResolverOptions,
  ErrorResolver,
  ErrorAdapterContext,
  ErrorResolverIssue,
  ErrorWireAdapter,
  FieldPath,
  NormalizedError,
  NormalizedFieldError,
  ParamFormatterFn,
  ParamFormatters,
  ResolvedError,
  ResolvedFieldError,
  ToastError,
  VerifyErrorMessages,
} from "./types.js";
export { formatPath, parseFieldPath, toBracketPath, toDotPath } from "@typedintl/shared";
export { bindErrors, createErrorClient } from "./client.js";
export type {
  ClientProblemError,
  CreateErrorClientOptions,
  DegradedProblem,
  ErrorBinding,
  ErrorClient,
  ErrorClientBaseOptions,
  ErrorClientIntl,
  ErrorClientIssue,
  ErrorContextOption,
  ErrorContextOptions,
  ErrorNamespace,
  ErrorNamespaces,
  ErrorTranslator,
  FormErrorPayload,
  FormFieldName,
  FieldProblem,
  KnownProblem,
  Presentation,
  Problem,
  ProblemMeta,
  RegistryLoader,
  RegistryOf,
  RegistrySourceOf,
  ResponseLike,
  ToFormErrorsOptions,
  UnknownProblem,
} from "./client-types.js";
export {
  createContractCheck,
  type ContractSkewIssue,
  type ContractSource,
} from "./contract-check.js";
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
  errorMessages,
  type CatalogHasErrorMessages,
  type CheckErrorCatalog,
  type CheckErrorMessagePart,
  type CheckErrorMessages,
  type ErrorCatalogBase,
  type ErrorCatalogIssues,
  type ErrorMessageEntry,
  type ErrorMessagesOptions,
  type ExcessErrorKeys,
} from "./messages.js";
export {
  ProblemError,
  type ProblemDocument,
  type ServerFieldProblem,
  type ServerProblem,
  type WireFieldError,
} from "./problem-error.js";
export {
  contractHeader,
  createProblems,
  type CreateProblemsOptions,
  type FieldArgs,
  type FieldProblemOf,
  type NoParams,
  type ProblemArgs,
  type ProblemBody,
  type ProblemContext,
  type ProblemOptions,
  type Problems,
  type SchemaIssueLike,
  type ServerProblemOf,
} from "./problems.js";
export {
  REGISTRY_SCHEMA_URL,
  toRegistryJson,
  type JsonValue,
  type RegistryJson,
  type RegistryJsonOptions,
} from "./registry/canonical.js";
export type {
  ErrorParamFormatContext,
  ErrorParamFormatters,
  ErrorParamText,
} from "./registry/format.js";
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
export type {
  CodeDef,
  CodeDeprecation,
  CodeOf,
  CodesRecord,
  ContextDefsOf,
  ContextInputOf,
  ContextNameOf,
  ContextRecord,
  CurrencyCode,
  DateTimeString,
  DomainDef,
  EnumOf,
  EnumsRecord,
  ErrorOrigin,
  ErrorRegistry,
  FieldCodeOf,
  HasContext,
  HasRequiredParams,
  MessageArg,
  MessageArgsOf,
  MessageParamDefsOf,
  Money,
  OriginOf,
  ServerCodeOf,
  ParamDef,
  ParamDefsOf,
  ParamsInputOf,
  ParamsOf,
  ParamType,
  PlainDateString,
  RegistryInput,
  RegistryLike,
  RetiredCode,
  SurfaceOf,
  UnknownEnumValue,
} from "./registry/types.js";
export { assertValidRegistry, validateRegistry, type RegistryIssue } from "./registry/validate.js";
export { problemSerializer, type SerializedProblemError } from "./serializer.js";
export { mapIssueToCode, type MappedIssueCode } from "./zod-codes.js";
