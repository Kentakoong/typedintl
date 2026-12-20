import { parseICU } from "@typedintl/core/syntax/icu";
import { loadCatalogs, type LocaleCatalog } from "./catalog/catalog.js";
import { needsParse } from "./catalog/icu-fast-path.js";
import { placeholdersOf } from "./catalog/message-shape.js";
import type { CliConfig } from "./project/config.js";
import type { SourceProvider } from "./types.js";

/** The params and tags a message takes, in first-use order. */
export interface MessageShape {
  readonly params: readonly string[];
  readonly tags: readonly string[];
}

/**
 * The params and tags of a message in the config's syntax. An ICU message that does not parse has
 * none here (`check` reports it as `icu-syntax`).
 *
 * @param message - The message text.
 * @param syntax - The config's syntax.
 * @returns Its params and tags.
 */
export function shapeOf(message: string, syntax: CliConfig["syntax"]): MessageShape {
  if (syntax === "icu") {
    if (!needsParse(message)) return { params: [], tags: [] };
    try {
      const { params, tags } = parseICU(message);
      return { params, tags };
    } catch {
      return { params: [], tags: [] };
    }
  }
  const { params, tags } = placeholdersOf(message, syntax);
  return { params: [...params], tags: [...tags] };
}

/** The params of every key (the call contract), the locales and the default locale. */
export interface ContractDump {
  readonly defaultLocale: string;
  readonly locales: readonly string[];
  readonly keys: Readonly<
    Record<string, { readonly params: readonly string[]; readonly tags: readonly string[] }>
  >;
}

/** What `explain` reads: the catalogs of a project, by locale. */
interface Explained {
  readonly catalogs: ReadonlyMap<string, LocaleCatalog>;
  readonly config: CliConfig;
}

async function load(sources: SourceProvider, config: CliConfig): Promise<Explained> {
  const loaded = await loadCatalogs(sources, config);
  const bad = loaded.errors[0];
  if (bad !== undefined) {
    throw new Error(
      `Cannot read ${bad.file}: ${bad.message}. Run "typedintl check" for the details.`,
    );
  }
  return { catalogs: loaded.catalogs, config };
}

/** The locales, the default one first. */
const localesOf = ({ catalogs, config }: Explained): string[] => [
  config.defaultLocale,
  ...[...catalogs.keys()].filter((locale) => locale !== config.defaultLocale).toSorted(),
];

/**
 * Every key of the project with the params its message takes: the contract a call site must meet,
 * as JSON (`typedintl explain`). A key only a non-default locale has is listed from
 * that locale's message.
 *
 * @param sources - The project's files.
 * @param config - Its config.
 * @returns The contract.
 */
export async function dumpContract(
  sources: SourceProvider,
  config: CliConfig,
): Promise<ContractDump> {
  const explained = await load(sources, config);
  const locales = localesOf(explained);
  const keys: Record<string, { params: readonly string[]; tags: readonly string[] }> = {};
  for (const locale of locales) {
    for (const [key, leaf] of explained.catalogs.get(locale)?.leaves ?? []) {
      if (!Object.hasOwn(keys, key)) keys[key] = shapeOf(leaf.value, config.syntax);
    }
  }
  return {
    defaultLocale: config.defaultLocale,
    locales,
    keys: Object.fromEntries(
      Object.entries(keys).toSorted(([left], [right]) => (left < right ? -1 : 1)),
    ),
  };
}
