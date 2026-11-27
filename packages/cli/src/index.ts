export {
  inferLocaleAndNamespace,
  loadCatalogs,
  type CatalogLeaf,
  type CatalogLoadError,
  type LoadedCatalogs,
  type LocaleCatalog,
} from "./catalog.js";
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
