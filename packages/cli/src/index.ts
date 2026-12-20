// The supported interface is the `typedintl` binary and the build plugins (`@typedintl/cli/vite`,
// `@typedintl/cli/next`). This root entry exposes the functions behind the commands, for tools
// that run them in-process; internals (scanner, transforms, formatters, workspace parsing) stay
// private so they can change between releases.
export { runCli, type CliIo } from "./cli.js";
export { TYPEDINTL_CLI_VERSION } from "./version.js";
export { checkProject, type CheckOptions, type KeyReference } from "./check/checker.js";
export {
  checkWorkspace,
  type WorkspaceCheckOptions,
  type WorkspaceCheckResult,
  type WorkspacePackageResult,
} from "./check/workspace.js";
export { scanSourceFiles, type ScanBatchOptions, type ScanItem } from "./check/scan-worker.js";
export { formatDiagnostics } from "./check/formatters.js";
export {
  loadCatalogs,
  readIcu,
  type CatalogMessage,
  type CatalogProject,
  type CatalogReadError,
  type CatalogSet,
  type IcuReading,
  type LoadCatalogsOptions,
} from "./check/catalog-api.js";
export {
  compileProject,
  type CompileError,
  type CompileOptions,
  type CompileResult,
  type CompiledFile,
} from "./precompile/compile.js";
export {
  migrateCatalogs,
  type MigrateOptions,
  type MigrateResult,
  type MigrateSource,
  type MigrateLayout,
  type MigrateTarget,
  type MigratedFile,
} from "./convert/migrate.js";
export {
  exportCatalog,
  importCatalog,
  type ExportCatalogOptions,
  type ImportCatalogOptions,
  type ImportCatalogResult,
  type TmsFormat,
} from "./convert/tms.js";
export {
  generateErrors,
  type GenErrorsLang,
  type GenErrorsOptions,
  type GenErrorsResult,
} from "./codegen/generate.js";
export {
  checkContract,
  pullContract,
  type ContractCheckOptions,
  type ContractCheckResult,
  type ContractFinding,
  type ContractLock,
  type PullOptions,
  type PullResult,
} from "./contract/vendor.js";
export {
  diffRegistries,
  type ChangeClass,
  type RegistryChange,
  type RegistryDiff,
  type VersionBump,
} from "./contract/diff.js";
export {
  importRegistry,
  type ImportRegistryFormat,
  type ImportRegistryOptions,
  type ImportRegistryResult,
} from "./contract/import-registry.js";
export type { RegistrySourceFormat } from "./contract/source.js";
export {
  loadCliConfig,
  parseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "./project/config.js";
export {
  createDiskSourceProvider,
  createMemorySourceProvider,
  type DiskSourceProviderOptions,
} from "./project/source-provider.js";
export { CHECK_RULE_IDS } from "./types.js";
export type {
  CheckResult,
  CheckRuleId,
  CheckStats,
  CustomRuleId,
  Diagnostic,
  DiagnosticFormat,
  DiagnosticSeverity,
  FormatOptions,
  RuleSeverity,
  SourceProvider,
  SyntaxKind,
} from "./types.js";
export type {
  CheckFinding,
  CheckMessage,
  CheckMessageArg,
  CustomCheckRule,
} from "@typedintl/core/config";
