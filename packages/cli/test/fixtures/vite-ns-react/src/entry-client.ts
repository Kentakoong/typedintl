import { hydrateNamespaces } from "@typedintl/core/namespace";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { App, type Page } from "./app";
import { createI18n, type Locale } from "./i18n";

/** What hydrating a server-rendered page reported. */
export interface Hydrated {
  /** The errors React recovered from (a hydration mismatch is one). */
  readonly errors: readonly string[];
  /** The page's text once hydrated. */
  readonly text: string;
}

/**
 * Hydrates the server's HTML as a browser does: the namespaces the server recorded load first,
 * then React hydrates in the same locale.
 */
export async function hydratePage(
  container: Element,
  locale: Locale,
  page: Page,
  state: unknown,
): Promise<Hydrated> {
  const i18n = createI18n();
  await hydrateNamespaces(i18n, state);
  const errors: string[] = [];
  await new Promise<void>((resolve) => {
    hydrateRoot(container, createElement(App, { i18n, locale, page, onReady: resolve }), {
      onRecoverableError: (error) => {
        errors.push(error instanceof Error ? error.message : String(error));
      },
    });
  });
  return { errors, text: container.textContent ?? "" };
}

/**
 * A browser's locale switch: the words of each locale in turn, in one instance. Its module is a
 * chunk of its own, like a page: the entry itself uses only the shell's namespace.
 */
export async function switchLocales(locales: readonly Locale[]): Promise<string[]> {
  const { words } = await import("./words");
  const i18n = createI18n();
  const out: string[] = [];
  for (const locale of locales) {
    // oxlint-disable-next-line no-await-in-loop -- One locale after the other, as a user switches.
    out.push(await words(i18n, locale));
  }
  return out;
}

declare global {
  /** The client entry's API, for the test that runs the built bundle (an app build keeps no exports). */
  var typedintlClient:
    | { hydratePage: typeof hydratePage; switchLocales: typeof switchLocales }
    | undefined;
}
globalThis.typedintlClient = { hydratePage, switchLocales };
