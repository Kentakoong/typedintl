export const TYPEDINTL_CLI_VERSION = "0.0.0" as const;

export {
  inferLocaleAndNamespace,
  loadCatalogs,
  type CatalogLeaf,
  type LoadedCatalogs,
  type LocaleCatalog,
} from "./catalog.js";
export { checkProject } from "./checker.js";
export { runCli, type CliIo } from "./cli.js";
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
export {
  isReportableStaticWording,
  scanSourceFile,
  scanSourceFiles,
  type ExtractedKeyRef,
  type FileScanResult,
  type HardcodedTextFinding,
  type KeyRefKind,
  type ScanBatchOptions,
  type ScanOptions,
} from "./scanner.js";
export {
  compileGlobs,
  createDiskSourceProvider,
  createMemorySourceProvider,
  matchesAnyGlob,
} from "./source-provider.js";
export {
  exportCatalog,
  flattenMessages,
  importCatalog,
  unflattenMessages,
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
  RuleSeverity,
  SourceProvider,
  SyntaxKind,
} from "./types.js";
