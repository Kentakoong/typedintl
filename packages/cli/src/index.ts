export {
  inferLocaleAndNamespace,
  loadCatalogs,
  type CatalogLeaf,
  type CatalogLoadError,
  type LoadedCatalogs,
  type LocaleCatalog,
} from "./catalog.js";
export {
  CatalogTransformError,
  isCatalogModule,
  transformCatalogModule,
  transformJsonCatalog,
  type IcuCompiler,
  type TransformCatalogOptions,
  type TransformCatalogResult,
  type TransformJsonCatalogOptions,
} from "./build/transform.js";
export { checkProject, type CheckOptions } from "./checker.js";
export {
  compileProject,
  type CompileError,
  type CompileOptions,
  type CompileResult,
  type CompiledFile,
} from "./compile.js";
export { runCli, type CliIo } from "./cli.js";
export {
  generateErrors,
  type GenErrorsLang,
  type GenErrorsOptions,
  type GenErrorsResult,
} from "./gen-errors.js";
export {
  checkContract,
  pullContract,
  registryHash,
  type ContractCheckOptions,
  type ContractCheckResult,
  type ContractFinding,
  type ContractLock,
  type PullOptions,
  type PullResult,
} from "./contract.js";
export {
  diffRegistries,
  versionBump,
  type ChangeClass,
  type RegistryChange,
  type RegistryDiff,
  type VersionBump,
} from "./contract-diff.js";
export { loadRegistrySource, type RegistrySourceOptions } from "./contract-source.js";
export {
  importRegistry,
  type ImportRegistryFormat,
  type ImportRegistryOptions,
  type ImportRegistryResult,
} from "./import-registry.js";
export { TYPEDINTL_CLI_VERSION } from "./version.js";
export {
  CliConfigSchema,
  getRuleSeverity,
  loadCliConfig,
  parseCliConfig,
  safeParseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "./config.js";
export {
  formatDiagnostics,
  getDiagnosticFormatter,
  githubFormatter,
  jsonFormatter,
  prettyFormatter,
  sarifFormatter,
} from "./formatters.js";
export {
  formatTsCatalog,
  migrateCatalogObject,
  migrateCatalogs,
  type MigrateOptions,
  type MigrateResult,
  type MigrateSource,
  type MigrateTarget,
  type MigratedFile,
} from "./migrate.js";
export { scanSourceFiles, type ScanBatchOptions, type ScanItem } from "./scan-worker.js";
export {
  isReportableStaticWording,
  scanSourceFile,
  type ExtractedKeyRef,
  type FileScanResult,
  type HardcodedTextFinding,
  type KeyRefKind,
  type ScanOptions,
} from "./scanner.js";
export {
  compileGlobs,
  createDiskSourceProvider,
  type DiskSourceProviderOptions,
  createMemorySourceProvider,
  matchesAnyGlob,
} from "./source-provider.js";
export { flattenMessages, unflattenMessages } from "./flatten.js";
export {
  exportCatalog,
  importCatalog,
  type ExportCatalogOptions,
  type ImportCatalogResult,
  type TmsFormat,
} from "./tms.js";
export type {
  CheckResult,
  CheckRuleId,
  CheckStats,
  Diagnostic,
  DiagnosticFormat,
  DiagnosticFormatter,
  DiagnosticSeverity,
  FormatOptions,
  RuleSeverity,
  SourceProvider,
  SyntaxKind,
} from "./types.js";
