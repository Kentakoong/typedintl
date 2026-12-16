export {
  inferLocaleAndNamespace,
  loadCatalogs,
  type CatalogLeaf,
  type CatalogLoadError,
  type LoadedCatalogs,
  type LocaleCatalog,
} from "./catalog/catalog.js";
export {
  CatalogTransformError,
  isCatalogModule,
  transformCatalogModule,
  transformJsonCatalog,
  UnsafeCatalogKeyError,
  type IcuCompiler,
  type TransformCatalogOptions,
  type TransformCatalogResult,
  type TransformJsonCatalogOptions,
} from "./precompile/transform.js";
export { checkProject, type CheckOptions } from "./check/checker.js";
export {
  compileProject,
  type CompileError,
  type CompileOptions,
  type CompileResult,
  type CompiledFile,
} from "./precompile/compile.js";
export { runCli, type CliIo } from "./cli.js";
export {
  generateErrors,
  type GenErrorsLang,
  type GenErrorsOptions,
  type GenErrorsResult,
} from "./codegen/generate.js";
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
} from "./contract/vendor.js";
export {
  diffRegistries,
  versionBump,
  type ChangeClass,
  type RegistryChange,
  type RegistryDiff,
  type VersionBump,
} from "./contract/diff.js";
export {
  loadRegistrySource,
  type RegistrySourceFormat,
  type RegistrySourceOptions,
} from "./contract/source.js";
export {
  importRegistry,
  type ImportRegistryFormat,
  type ImportRegistryOptions,
  type ImportRegistryResult,
} from "./contract/import-registry.js";
export { TYPEDINTL_CLI_VERSION } from "./version.js";
export {
  CliConfigSchema,
  getRuleSeverity,
  loadCliConfig,
  parseCliConfig,
  safeParseCliConfig,
  type CliConfig,
  type CliConfigInput,
} from "./project/config.js";
export {
  formatDiagnostics,
  getDiagnosticFormatter,
  githubFormatter,
  jsonFormatter,
  prettyFormatter,
  resolveReportPaths,
  sarifFormatter,
  toReportPath,
  type ReportPathInputs,
  type ReportPaths,
} from "./check/formatters.js";
export {
  formatTsCatalog,
  migrateCatalogObject,
  migrateCatalogs,
  type MigrateOptions,
  type MigrateResult,
  type MigrateSource,
  type MigrateLayout,
  type MigrateTarget,
  type MigratedFile,
} from "./convert/migrate.js";
export {
  createScanPool,
  scanSourceFiles,
  type ScanBatchOptions,
  type ScanItem,
  type ScanPool,
} from "./check/scan-worker.js";
export {
  checkWorkspace,
  findWorkspacePackages,
  parseWorkspaceYaml,
  type WorkspaceCheckOptions,
  type WorkspaceCheckResult,
  type WorkspacePackageResult,
} from "./check/workspace.js";
export {
  isReportableStaticWording,
  scanSourceFile,
  type DynamicKeyFinding,
  type ExtractedKeyRef,
  type FileScanResult,
  type HardcodedTextFinding,
  type KeyRefKind,
  type ScanOptions,
  type SourceParseError,
} from "./check/scanner.js";
export {
  compileGlobs,
  createDiskSourceProvider,
  type DiskSourceProviderOptions,
  createMemorySourceProvider,
  matchesAnyGlob,
} from "./project/source-provider.js";
export { flattenMessages, unflattenMessages } from "./catalog/flatten.js";
export {
  exportCatalog,
  importCatalog,
  type ExportCatalogOptions,
  type ImportCatalogOptions,
  type ImportCatalogResult,
  type TmsFormat,
} from "./convert/tms.js";
export { CHECK_RULE_IDS } from "./types.js";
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
